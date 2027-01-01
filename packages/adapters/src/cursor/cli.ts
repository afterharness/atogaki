import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { RawEvent, SessionRef } from "../adapter.js";
import { withDatabase } from "../sqlite.js";
import { findJsonl, isObject, parseObject, peek, readJsonl, type Json } from "../util.js";
import { changedAt } from "./ide.js";
import { callEvents, type Call } from "./tools.js";

/** The CLI's own folders: the one it is told to use, and the one it uses otherwise. */
function configFolders(): string[] {
  const { CURSOR_CONFIG_DIR, XDG_CONFIG_HOME } = process.env;
  const own = CURSOR_CONFIG_DIR || (XDG_CONFIG_HOME ? join(XDG_CONFIG_HOME, "cursor") : undefined);
  return [...new Set([...(own ? [own] : []), join(homedir(), ".cursor")])];
}

const partsOf = (content: unknown): Json[] => (Array.isArray(content) ? content.filter(isObject) : typeof content === "string" ? [{ type: "text", text: content }] : []);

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
interface Reply {
  text: string;
  isError: boolean;
}

/** Adds the result of a call to it, when it has one. */
function settle(call: Call, reply: Reply | undefined): Call {
  if (!reply) return call;
  const ok = !reply.isError && !/^Error: /.test(reply.text);
  if (call.name !== "Shell") return { ...call, ok };
  // The output is between two fences, and may have fences in it too.
  const report = /^Exit code: (-?\d+)(?:\n+Command output:\n+```\n([\s\S]*)\n```)?/.exec(reply.text);
  return report ? { ...call, exit: Number(report[1]), output: report[2] ?? "" } : { ...call, ok, output: reply.text };
}

/** Translates messages in the order they were sent, from the chat store or a transcript. */
function messageEvents(messages: Json[], who: { agent: string; parent?: string }, children: string[] = []): RawEvent[] {
  const replies = new Map<string, Reply>();
  for (const message of messages) {
    if (message.role !== "tool") continue;
    for (const part of partsOf(message.content)) {
      if (part.type !== "tool-result") continue;
      const shown = partsOf(part.experimental_content).map((item) => String(item.text ?? "")).join("\n");
      const text = typeof part.result === "string" ? part.result : shown || JSON.stringify(part.result ?? "");
      const isError = part.isError === true || message.providerOptions?.cursor?.highLevelToolCallResult?.isError === true;
      replies.set(String(part.toolCallId), { text, isError });
    }
  }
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

/** Reads a number in the format that protobuf packs them in; null at the end of the data. */
function varint(data: Uint8Array, start: number): { value: number; next: number } | null {
  let value = 0;
  for (let at = start, scale = 1; at < data.length; at++, scale *= 128) {
    const byte = data[at] as number;
    value += (byte & 127) * scale;
    if (byte < 128) return { value, next: at + 1 };
  }
  return null;
}

/** The fields of a protobuf message that hold bytes, in order; null when it is not one. */
function byteFields(data: Uint8Array): { field: number; bytes: Uint8Array }[] | null {
  const fields: { field: number; bytes: Uint8Array }[] = [];
  for (let at = 0; at < data.length; ) {
    const key = varint(data, at);
    if (!key) return null;
    const wire = key.value % 8;
    at = key.next;
    if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 0 || wire === 2) {
      const number = varint(data, at);
      if (!number) return null;
      at = number.next;
      if (wire === 0) continue;
      if (at + number.value > data.length) return null;
      fields.push({ field: Math.floor(key.value / 8), bytes: data.subarray(at, at + number.value) });
      at += number.value;
    } else return null;
  }
  return fields;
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
    const fields = byteFields(list) ?? [];
    const ids = fields.filter(({ field, bytes }) => field === 1 && bytes.length === 32).map(({ bytes }) => Buffer.from(bytes).toString("hex"));
    if (ids.length === 0 || !ids.every((id) => messages.has(id))) continue;
    for (const id of ids) order.add(id);
    const address = fields.find(({ field }) => field === 9);
    try {
      if (address) cwd = fileURLToPath(Buffer.from(address.bytes).toString("utf8"));
    } catch {
      // A folder on another computer.
    }
  }
  return { messages: [...order].map((id) => parseObject(messages.get(id))), ...(cwd ? { cwd } : {}) };
}

/** Opens a chat of the CLI; null when the database is not one. */
export async function openStore(path: string): Promise<SessionRef | null> {
  const beside = parseObject(await readFile(join(dirname(path), "meta.json"), "utf8").catch(() => ""));
  const updated = await changedAt(path);
  try {
    return withDatabase(path, (db) => {
      const meta = storeMeta(db);
      if (typeof meta.agentId !== "string") return null;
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

/** The transcripts of a chat's subagents, by id. Both the CLI and the editor write them. */
async function subagents(id: string, beside?: string): Promise<Map<string, string>> {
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
  return found;
}

const readTranscript = async (path: string): Promise<Json[]> => {
  const rows: Json[] = [];
  for await (const row of readJsonl(path)) rows.push({ role: row.role, content: row.message?.content });
  return rows;
};

export async function readCli(ref: SessionRef): Promise<RawEvent[]> {
  const isStore = extname(ref.path) === ".db";
  const messages = isStore ? withDatabase(ref.path, (db) => readMessages(db).messages) : await readTranscript(ref.path);
  const children = await subagents(ref.id, isStore ? undefined : dirname(ref.path));
  const events = messageEvents(messages, { agent: "main" }, [...children.keys()]);
  for (const [agent, path] of children) {
    const inner = messageEvents(await readTranscript(path), { agent, parent: "main" });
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
