import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { RawEvent, SessionRef } from "../adapter.js";
import { partsOf, repliesOf, settle, type Reply } from "../cursor/cli.js";
import { changedAt } from "../cursor/ide.js";
import { callEvents, type Call } from "../cursor/tools.js";
import { bytesOf, idsOf, messageOf, numberOf, parseFields, textOf, type Field } from "../protobuf.js";
import { withDatabase } from "../sqlite.js";
import { isObject, parseObject, parseUnified, type Json } from "../util.js";
import { grokFolder } from "./transcript.js";

const BLOB = "agentKv:blob:";

const bytes = (value: unknown): Uint8Array | undefined => (typeof value === "string" ? Buffer.from(value) : value instanceof Uint8Array ? value : undefined);

const blob = (db: DatabaseSync, id: string): Uint8Array | undefined => bytes(db.prepare("select value from cursorDiskKV where key = ?").get(`${BLOB}${id}`)?.value);

const item = (db: DatabaseSync, name: string): Json => parseObject(Buffer.from(bytes(db.prepare("select value from ItemTable where key = ?").get(`agentHost:${name}`)?.value) ?? []).toString("utf8"));

/** The newest state of a chat: what it points to, and the turns it is made of. */
interface State {
  fields: Field[];
  turns: string[];
}

/**
 * Finds the turns of a chat. They are listed in its state, or, in the newer of
 * two layouts, in numbered rows that a JSON header before the state points to.
 */
function readState(db: DatabaseSync): State {
  const root = blob(db, String(item(db, "sessionManifest").latestRootBlobIdHex)) ?? new Uint8Array();
  const length = root.length > 4 ? Buffer.from(root).readUInt32LE(0) : 0;
  if (root[4] !== 0x7b || length === 0 || 4 + length > root.length) {
    const fields = parseFields(root);
    return { fields, turns: idsOf(fields, 8) };
  }
  const header = parseObject(Buffer.from(root.subarray(4, 4 + length)).toString("utf8"));
  const [start, end]: unknown[] = Array.isArray(header.turns) ? header.turns : [];
  const row = (index: unknown) => `agentHost:turns:${String(index).padStart(12, "0")}`;
  const rows = typeof start === "number" && typeof end === "number" ? db.prepare("select value from cursorDiskKV where key >= ? and key < ? order by key").all(row(start), row(end)) : [];
  const turns = rows.flatMap(({ value }) => {
    const id = bytes(value)?.subarray(0, 32);
    return id?.length === 32 ? [Buffer.from(id).toString("hex")] : [];
  });
  return { fields: parseFields(root.subarray(4 + length)), turns: [...turns, ...(typeof header.lastTurn === "string" ? [header.lastTurn] : [])] };
}

/** A prompt and the steps that followed it. */
interface Turn {
  prompt: string;
  t: number | null;
  model: string;
  steps: string[];
}

function readTurn(db: DatabaseSync, id: string): Turn {
  const turn = messageOf(parseFields(blob(db, id)), 1);
  const said = parseFields(blob(db, idsOf(turn, 1)[0] ?? ""));
  const long = idsOf(said, 18)[0];
  const text = textOf(said, 1) || (long ? Buffer.from(blob(db, long) ?? []).toString("utf8") : "");
  // The app writes some prompts itself, such as when a task in the background is done.
  return { prompt: numberOf(said, 5) ? "" : text.trim(), t: numberOf(said, 25) ?? null, model: textOf(turn, 7), steps: idsOf(turn, 2) };
}

/** Results that mean the person or a rule said no, by the number of the tool they belong to. */
const DENIED: Record<number, number[]> = { 1: [4, 7], 3: [4, 6], 12: [3, 4, 6], 13: [3], 15: [3, 4], 18: [3], 37: [3] };

/** Fields of a call that are not the tool itself. */
const ABOUT = new Set([54, 57, 59, 60]);

/** The record of a call among the steps, which has its times and what became of it. */
function readCall(db: DatabaseSync, step: Field[]): { id: string; start: number | undefined; end: number | undefined; denied: boolean; diff: string } {
  let call = messageOf(step, 2);
  // A long one is kept apart, with its id in its place.
  const full = idsOf(messageOf(call, 34), 1)[0];
  if (full) call = messageOf(parseFields(blob(db, full)), 2);
  const tool = call.find((field) => field.bytes && !ABOUT.has(field.number));
  const result = messageOf(parseFields(tool?.bytes), 2);
  return {
    id: textOf(call, 57),
    start: numberOf(call, 59),
    end: numberOf(call, 60),
    denied: !bytesOf(result, 1) && result.some((field) => field.bytes && DENIED[tool?.number ?? 0]?.includes(field.number)),
    diff: tool?.number === 12 ? textOf(messageOf(result, 1), 5) : "",
  };
}

/** What the messages say about each call: the steps do not have its arguments in a form that is known. */
interface Asked {
  name: string;
  args: unknown;
  model?: string;
}

function readMessages(db: DatabaseSync): { asked: Map<string, Asked>; replies: Map<string, Reply> } {
  const messages = db
    .prepare("select cast(value as text) as value from cursorDiskKV where key >= ? and key < ? and hex(substr(value, 1, 1)) = '7B'")
    .all(BLOB, "agentKv:blob;")
    .map(({ value }) => parseObject(value));
  const asked = new Map<string, Asked>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const parts = partsOf(message.content);
    const model = parts.map((part) => part.providerOptions?.cursor?.modelName).find((name) => typeof name === "string" && name !== "");
    for (const part of parts) {
      if (part.type === "tool-call") asked.set(String(part.toolCallId), { name: String(part.toolName), args: part.args, ...(model ? { model } : {}) });
    }
  }
  return { asked, replies: repliesOf(messages) };
}

/** Subagents by the chat and the call that started them, as the app that runs them wrote down. */
function readChildren(sessions: string): { parent: string; call: string; child: string }[] {
  const path = join(dirname(sessions), "data.sqlite");
  if (!existsSync(path)) return [];
  const key = "agentHostDaemon:execConfig:";
  try {
    return withDatabase(path, (db) =>
      db
        .prepare("select key, cast(value as text) as value from ItemTable where key >= ? and key < ?")
        .all(key, "agentHostDaemon:execConfig;")
        .flatMap((row) => {
          const { parent } = parseObject(row.value);
          return isObject(parent) && typeof parent.parentSessionId === "string" ? [{ parent: parent.parentSessionId, call: String(parent.parentToolCallId), child: String(row.key).slice(key.length) }] : [];
        }),
    );
  } catch {
    return [];
  }
}

/** Reads a chat of the app, and the chats of its subagents where they were started. */
export function readHost(path: string, who: { agent: string; parent?: string } = { agent: "main" }, seen = new Set<string>()): RawEvent[] {
  if (seen.has(path) || !existsSync(path)) return [];
  seen.add(path);
  const sessions = dirname(dirname(path));
  const chat = basename(dirname(path));
  const children = new Map(readChildren(sessions).filter(({ parent }) => parent === chat).map(({ call, child }) => [call, child]));
  return withDatabase(path, (db) => {
    const { asked, replies } = readMessages(db);
    const prefix = who.agent === "main" ? "" : `${who.agent}.`;
    const events: RawEvent[] = [];
    let last: number | null = null;
    for (const [index, turnId] of readState(db).turns.entries()) {
      const turn = readTurn(db, turnId);
      // A step without a time came after the one before it.
      last = turn.t ?? last;
      const base = `${prefix}t${index + 1}`;
      if (turn.prompt !== "" && who.agent === "main") events.push({ id: base, ...who, t: last, kind: "prompt", text: turn.prompt });
      if (turn.model !== "") events.push({ kind: "meta", model: turn.model, agent: who.agent });
      for (const [at, stepId] of turn.steps.entries()) {
        const step = parseFields(blob(db, stepId));
        const id = `${base}.${at + 1}`;
        const [said, thought] = [messageOf(step, 1), messageOf(step, 3)];
        if (thought.length > 0) {
          const [start, end] = [numberOf(thought, 3), numberOf(thought, 4)];
          last = start ?? last;
          events.push({ id, ...who, t: last, ...(start && end ? { ms: Math.max(0, end - start) } : {}), kind: "think" });
        } else if (said.length > 0) {
          last = numberOf(said, 2) ?? last;
          const text = textOf(said, 1).trim();
          if (text !== "") events.push({ id, ...who, t: last, kind: "say", text });
        } else if (bytesOf(step, 2)) {
          const ran = readCall(db, step);
          last = ran.start ?? last;
          const { name, args, model } = asked.get(ran.id) ?? { name: "unknown", args: {} };
          if (model) events.push({ kind: "meta", model, agent: who.agent });
          const child = children.get(ran.id);
          const hunks = parseUnified(ran.diff).filter((hunk) => hunk.length > 0);
          const isNew = name === "Write" && hunks.flat().every((line) => line.op === "+");
          const call: Call = {
            name,
            input: isObject(args) ? args : { input: args },
            ...(child ? { child } : {}),
            ...(ran.denied ? { denied: true } : {}),
            ...(hunks.length > 0 ? { change: { op: isNew ? "create" : "modify", hunks } } : {}),
          };
          const common = { id, ...who, t: last, ...(ran.start && ran.end ? { ms: Math.max(0, ran.end - ran.start) } : {}) };
          const made = callEvents(settle(call, replies.get(ran.id)), common);
          const inner = child ? readHost(join(sessions, child, "session.sqlite"), { agent: child, parent: who.agent }, seen) : [];
          for (const event of made) {
            if (event.kind === "agent" && event.op === "finished") events.push(...inner, { ...event, t: ran.end ?? last });
            else events.push(event);
          }
          if (!made.some((event) => event.kind === "agent" && event.op === "finished")) events.push(...inner);
        }
      }
    }
    return events;
  });
}

/** Whether the app copied this chat from what the CLI or Cursor had saved before. */
export const isCopy = (path: string): boolean => withDatabase(path, (db) => String(item(db, "sessionManifest").origin).startsWith("migrated"));

/** Opens a chat of the app; null when the database is not one, or nothing was asked in it. */
export async function openHost(path: string): Promise<SessionRef | null> {
  const meta = parseObject(await readFile(join(dirname(path), "meta.json"), "utf8").catch(() => ""));
  const updated = await changedAt(path);
  try {
    return withDatabase(path, (db) => {
      const { fields, turns } = readState(db);
      const first = turns.map((id) => readTurn(db, id)).find(({ prompt }) => prompt !== "");
      if (!first) return null;
      const title = item(db, "listingProjection").title || meta.title || first.prompt.split("\n")[0]?.slice(0, 80);
      const address = fields.filter(({ number }) => number === 9).at(-1)?.bytes;
      const named = Array.isArray(meta.workspacePaths) ? meta.workspacePaths[0] : undefined;
      const cwd = typeof named === "string" && named !== "" ? named : address && Buffer.from(address).toString("utf8").startsWith("file:///") ? fileURLToPath(Buffer.from(address).toString("utf8")) : undefined;
      return {
        id: basename(dirname(path)),
        harness: "grok",
        path,
        ...(cwd ? { cwd } : {}),
        ...(title ? { title: String(title) } : {}),
        updated,
        ...(first.t === null ? { fidelity: { time: false, output: true, hunks: true, agents: true } } : {}),
      };
    });
  } catch {
    return null;
  }
}

/** Where chats are kept: by the CLI, by the app, and by the app under the two names it had while it was being made. */
async function sessionFolders(): Promise<string[]> {
  const roots = [join(grokFolder(), "agent-host"), join(grokFolder(), "agent-host-daemon"), join(homedir(), ".cursor-agents"), join(homedir(), ".molten-glass")];
  const more: string[] = [];
  for (const root of roots) {
    for (const group of ["backends", "hosts"]) more.push(...(await readdir(join(root, group)).catch(() => [])).map((name) => join(root, group, name)));
  }
  return [...roots, ...more].map((root) => join(root, "sessions"));
}

/** The chats that a person started in the app or in version 2 of the CLI, newest first. */
export async function listHosts(): Promise<SessionRef[]> {
  const found: { path: string; updated: number }[] = [];
  for (const folder of await sessionFolders()) {
    const hidden = new Set(readChildren(folder).map(({ child }) => child));
    for (const id of await readdir(folder).catch(() => [])) {
      const path = join(folder, id, "session.sqlite");
      if (!hidden.has(id) && existsSync(path)) found.push({ path, updated: await changedAt(path) });
    }
  }
  const newest = found.sort((a, b) => b.updated - a.updated).slice(0, 200);
  return (await Promise.all(newest.map(({ path }) => openHost(path)))).filter((ref) => ref !== null);
}
