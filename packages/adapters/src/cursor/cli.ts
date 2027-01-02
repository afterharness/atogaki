import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { RawEvent, SessionRef } from "../adapter.js";
import { idsOf, parseFields, textOf } from "../protobuf.js";
import { withDatabase } from "../sqlite.js";
import { diffHunks, findJsonl, isObject, parseObject, peek, readJsonl, type Json } from "../util.js";
import { changedAt } from "./ide.js";
import { callEvents, type Call } from "./tools.js";

/** The CLI's own folders: the one it is told to use, and the one it uses otherwise. */
function configFolders(): string[] {
  const { CURSOR_CONFIG_DIR, XDG_CONFIG_HOME } = process.env;
  const own = CURSOR_CONFIG_DIR || (XDG_CONFIG_HOME ? join(XDG_CONFIG_HOME, "cursor") : undefined);
  return [...new Set([...(own ? [own] : []), join(homedir(), ".cursor")])];
}

/** The parts of a message. One that is only text is a single part. */
export const partsOf = (content: unknown): Json[] => (Array.isArray(content) ? content.filter(isObject) : typeof content === "string" ? [{ type: "text", text: content }] : []);

/**
 * What a person typed, or an empty string. Cursor puts it in a tag, next to
 * the time and its own reminders, and saves context without it the same way.
 */
function promptText(content: unknown): string {
  const text = partsOf(content)
    .map((part) => (part.type === "text" ? String(part.text ?? "") : ""))
    .join("\n");
  const asked = [...text.matchAll(/<user_query>([\s\S]*?)<\/user_query>/g)].map((match) => (match[1] as string).trim());
  if (asked.length > 0) return asked.join("\n").trim();
  return /^\s*(<|\[Previous conversation summary\])/.test(text) ? "" : text.trim();
}

/** How a call ended, as the model was told. */
export interface Reply {
  text: string;
  isError: boolean;
  /** The same for programs, which newer versions save next to it: one field that says how it ended, with the details. */
  output: Json;
}

/** What the details of a result add to a call: the file before and after, all tasks, and the subagent. */
function detailsOf({ success }: Json): Partial<Call> {
  if (!isObject(success)) return {};
  const { beforeFullFileContent: before, afterFullFileContent: after, todos, agentId } = success;
  return {
    ...(typeof after === "string" ? { change: { op: typeof before === "string" ? "modify" : "create", hunks: diffHunks(typeof before === "string" ? before : "", after) } } : {}),
    ...(Array.isArray(todos) ? { todos } : {}),
    ...(typeof agentId === "string" ? { child: agentId } : {}),
  };
}

/** Adds the result of a call to it, when it has one. */
export function settle(asked: Call, reply: Reply | undefined): Call {
  if (!reply) return asked;
  const call = { ...detailsOf(reply.output), ...asked };
  const ok = !reply.isError && !/^Error: /.test(reply.text);
  if (reply.output.rejected) return { ...call, ok: false, denied: true };
  const name = call.name === "CallDynamicTool" && call.input.namespace === "cursor" ? call.input.toolName : call.name;
  if (name !== "Shell") return { ...call, ok };
  // The output is between two fences, and may have fences in it too.
  const report = /^Exit code: (-?\d+)(?:\n+Command output:\n+```\n([\s\S]*)\n```)?/.exec(reply.text);
  return report ? { ...call, exit: Number(report[1]), output: report[2] ?? "" } : { ...call, ok, output: reply.text };
}

/** The results in these messages, by the id of their call. */
export function repliesOf(messages: Json[]): Map<string, Reply> {
  const replies = new Map<string, Reply>();
  for (const message of messages) {
    if (message.role !== "tool") continue;
    for (const part of partsOf(message.content)) {
      if (part.type !== "tool-result") continue;
      const shown = partsOf(part.experimental_content).map((item) => String(item.text ?? "")).join("\n");
      const text = typeof part.result === "string" ? part.result : shown || JSON.stringify(part.result ?? "");
      const detailed = (part.providerOptions ?? message.providerOptions)?.cursor?.highLevelToolCallResult;
      replies.set(String(part.toolCallId), { text, isError: part.isError === true || detailed?.isError === true, output: isObject(detailed?.output) ? detailed.output : {} });
    }
  }
  return replies;
}

/** Translates messages in the order they were sent, from the chat store or a transcript. */
function messageEvents(messages: Json[], who: { agent: string; parent?: string }, children: string[] = []): RawEvent[] {
  const replies = repliesOf(messages);
  const events: RawEvent[] = [];
  for (const [index, { role, content }] of messages.entries()) {
    const id = `${who.agent === "main" ? "" : `${who.agent}.`}m${index + 1}`;
    if (role === "user" && who.agent === "main") {
      const text = promptText(content);
      if (text !== "") events.push({ id, ...who, t: null, kind: "prompt", text });
    }
    if (role !== "assistant") continue;
    for (const [at, part] of partsOf(content).entries()) {
      const common = { id: `${id}.${at + 1}`, ...who, t: null };
      const model = part.providerOptions?.cursor?.modelName;
      if (typeof model === "string" && model !== "") events.push({ kind: "meta", model, agent: who.agent });
      if (part.type === "text") {
        // Transcripts have this in place of some of the text.
        const text = String(part.text ?? "").replaceAll("[REDACTED]", "").trim();
        if (text !== "") events.push({ ...common, kind: "say", text });
      } else if (part.type === "reasoning" || part.type === "redacted-reasoning") {
        events.push({ ...common, kind: "think" });
      } else if (part.type === "tool-call" || part.type === "tool_use") {
        const args = part.args ?? part.input;
        const reply = replies.get(String(part.toolCallId));
        const child = children.find((name) => reply?.text.includes(name));
        const call: Call = { name: String(part.toolName ?? part.name), input: isObject(args) ? args : { input: args }, ...(child ? { child } : {}) };
        events.push(...callEvents(settle(call, reply), common));
      }
    }
  }
  return events;
}

/** Settings of a chat, which its store keeps as JSON written in hexadecimal. */
const storeMeta = (db: DatabaseSync): Json => parseObject(Buffer.from(String(db.prepare("select value from meta where key = '0'").get()?.value ?? ""), "hex").toString("utf8"));

/**
 * The messages of a chat store, and the folder it names.
 *
 * Every message is a row, and after each step one more row lists those that
 * make up the chat. The last list leaves out what Cursor has summarized since,
 * so all lists are read, oldest first. Those rows are protobuf: field 1 repeats
 * the ids of the messages, and field 9 is the address of the folder.
 */
function readMessages(db: DatabaseSync): { messages: Json[]; cwd?: string } {
  const messages = new Map<string, string>();
  const lists: Uint8Array[] = [];
  for (const row of db.prepare("select id, data from blobs order by rowid").all()) {
    const data = typeof row.data === "string" ? Buffer.from(row.data) : (row.data as Uint8Array | null);
    if (!data) continue;
    if (data[0] === 0x7b) messages.set(String(row.id), Buffer.from(data).toString("utf8"));
    else lists.push(data);
  }
  const order = new Set<string>();
  let cwd: string | undefined;
  for (const list of lists) {
    const fields = parseFields(list);
    const ids = idsOf(fields, 1);
    if (ids.length === 0 || !ids.every((id) => messages.has(id))) continue;
    for (const id of ids) order.add(id);
    const address = textOf(fields, 9);
    try {
      if (address !== "") cwd = fileURLToPath(address);
    } catch {
      // A folder on another computer.
    }
  }
  return { messages: [...order].map((id) => parseObject(messages.get(id))), ...(cwd ? { cwd } : {}) };
}

/** The chat that started this one, when it is a subagent's. */
const parentOf = (meta: Json): string | undefined => (isObject(meta.subagentInfo) && typeof meta.subagentInfo.parentAgentId === "string" ? meta.subagentInfo.parentAgentId : undefined);

/** Opens a chat of the CLI; null when the database is not one, or is a subagent's. */
export async function openStore(path: string, { agents = false } = {}): Promise<SessionRef | null> {
  const beside = parseObject(await readFile(join(dirname(path), "meta.json"), "utf8").catch(() => ""));
  const updated = await changedAt(path);
  try {
    return withDatabase(path, (db) => {
      const meta = storeMeta(db);
      if (typeof meta.agentId !== "string" || (!agents && parentOf(meta))) return null;
      const { messages, cwd: named } = readMessages(db);
      const prompt = messages.filter(({ role }) => role === "user").map(({ content }) => promptText(content)).find((text) => text !== "");
      if (!prompt) return null;
      const cwd = typeof beside.cwd === "string" && beside.cwd !== "" ? beside.cwd : named;
      const title = meta.name || beside.title || prompt.split("\n")[0]?.slice(0, 80);
      return {
        id: meta.agentId,
        harness: "cursor",
        path,
        ...(cwd ? { cwd } : {}),
        ...(title ? { title: String(title) } : {}),
        updated,
        fidelity: { time: false, output: true, hunks: true, agents: true },
      };
    });
  } catch {
    return null;
  }
}

/**
 * The chats of a chat's subagents, by id. Both the CLI and the editor write
 * transcripts of them, and newer versions of the CLI also give each a store
 * like its parent's, which has results.
 */
async function subagents(id: string, path: string): Promise<Map<string, string>> {
  const isStore = extname(path) === ".db";
  const beside = isStore ? undefined : dirname(path);
  const folders = beside ? [beside] : [];
  for (const config of configFolders()) {
    for (const project of await readdir(join(config, "projects")).catch(() => [])) {
      folders.push(join(config, "projects", project, "agent-transcripts", id));
    }
  }
  const found = new Map<string, string>();
  for (const folder of folders) {
    for (const name of await readdir(join(folder, "subagents")).catch(() => [])) {
      if (name.endsWith(".jsonl")) found.set(basename(name, ".jsonl"), join(folder, "subagents", name));
    }
  }
  const chats = dirname(dirname(path));
  for (const name of isStore ? await readdir(chats).catch(() => []) : []) {
    const store = join(chats, name, "store.db");
    try {
      if (existsSync(store) && withDatabase(store, (db) => parentOf(storeMeta(db))) === id) found.set(name, store);
    } catch {
      // One that cannot be read has its transcript.
    }
  }
  return found;
}

const readTranscript = async (path: string): Promise<Json[]> => {
  const rows: Json[] = [];
  for await (const row of readJsonl(path)) rows.push({ role: row.role, content: row.message?.content });
  return rows;
};

/** Reads a chat, and the chats of its subagents where they were started. */
export async function readCli({ id, path }: { id: string; path: string }, who: { agent: string; parent?: string } = { agent: "main" }, seen = new Set<string>()): Promise<RawEvent[]> {
  if (seen.has(path)) return [];
  seen.add(path);
  const messages = extname(path) === ".db" ? withDatabase(path, (db) => readMessages(db).messages) : await readTranscript(path);
  const children = await subagents(id, path);
  const events = messageEvents(messages, who, [...children.keys()]);
  for (const [agent, own] of children) {
    const inner = await readCli({ id: agent, path: own }, { agent, parent: who.agent }, seen);
    // Without a clock, the order of the events is all that says when something happened.
    const start = events.findIndex((event) => event.kind === "agent" && event.child === agent);
    events.splice(start < 0 ? events.length : start + 1, 0, ...inner);
  }
  return events;
}

/** A path the way Cursor names a project's folder after it. What it replaces cannot be told from the name. */
const slugOf = (path: string) => path.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Finds the folder that a transcript belongs to. It only says so in the name of
 * its project, which cannot be read back, but some path that the agent used is
 * usually in that folder. The one that gives the same name is it.
 */
function folderOf(path: string, rows: Json[]): string | undefined {
  const project = /\/projects\/([^/]+)\/agent-transcripts\//.exec(path)?.[1];
  if (!project) return undefined;
  const inputs = rows.flatMap((row) => partsOf(row.message?.content).flatMap((part) => (isObject(part.input) ? Object.values(part.input) : [])));
  for (const value of inputs) {
    if (typeof value !== "string" || !isAbsolute(value)) continue;
    for (let folder = value; folder !== dirname(folder); folder = dirname(folder)) {
      if (slugOf(folder) === slugOf(project)) return folder;
    }
  }
  return undefined;
}

/** Opens a transcript; null when the file is not one. Its rows have a role, and no type or id. */
export async function openTranscript(path: string): Promise<SessionRef | null> {
  const { head, tail } = await peek(path);
  const talk = head.filter((row) => row.type === undefined);
  const isMessage = (row: Json | undefined) => (row?.role === "user" || row?.role === "assistant") && Array.isArray(row.message?.content);
  if (!isMessage(talk[0]) || talk[0]?.id !== undefined) return null;
  const prompt = talk.filter(({ role }) => role === "user").map(({ message }) => promptText(message?.content)).find((text) => text !== "");
  const cwd = folderOf(path, [...head, ...tail]);
  const title = prompt?.split("\n")[0]?.slice(0, 80);
  return {
    id: basename(path, ".jsonl"),
    harness: "cursor",
    path,
    ...(cwd ? { cwd } : {}),
    ...(title ? { title } : {}),
    updated: (await stat(path)).mtimeMs,
    fidelity: { time: false, output: false, hunks: true, agents: true },
  };
}

/** The chats of the CLI, from their stores. */
export async function listStores(): Promise<SessionRef[]> {
  const paths: string[] = [];
  for (const config of configFolders()) {
    for (const folder of await readdir(join(config, "chats")).catch(() => [])) {
      for (const chat of await readdir(join(config, "chats", folder)).catch(() => [])) paths.push(join(config, "chats", folder, chat, "store.db"));
    }
  }
  const files = await Promise.all(paths.filter((path) => existsSync(path)).map(async (path) => ({ path, updated: await changedAt(path) })));
  const newest = files.sort((a, b) => b.updated - a.updated).slice(0, 200);
  return (await Promise.all(newest.map(({ path }) => openStore(path)))).filter((ref) => ref !== null);
}

/**
 * Chats of which only a transcript is left.
 * @param known ids of those that a better record was found of.
 */
export async function listTranscripts(known: Set<string>): Promise<SessionRef[]> {
  const files = (await Promise.all(configFolders().map((config) => findJsonl(join(config, "projects"))))).flat();
  const own = files.filter(({ path }) => /\/agent-transcripts\/(?!.*\/subagents\/)/.test(path) && !known.has(basename(path, ".jsonl")));
  return (await Promise.all(own.slice(0, 200).map(({ path }) => openTranscript(path)))).filter((ref) => ref !== null);
}
