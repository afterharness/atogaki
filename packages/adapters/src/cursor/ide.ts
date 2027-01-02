import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { RawEvent, SessionRef } from "../adapter.js";
import { withDatabase } from "../sqlite.js";
import { diffHunks, isObject, millis, parseDiffLines, parseObject, type Json } from "../util.js";
import { callEvents, type Call } from "./tools.js";

/** Where Cursor, like the editor it is built on, keeps what belongs to the person. */
export function userFolder(): string {
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "Cursor", "User");
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "Cursor", "User");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "Cursor", "User");
}

/** What is known about a chat without reading it. */
interface Head {
  id: string;
  title?: string;
  cwd?: string;
  updated: number;
}

/** The folder in a `file:` address, or nothing when it is one on another computer. */
function folderOf(address: unknown): string | undefined {
  try {
    return typeof address === "string" ? fileURLToPath(address) : undefined;
  } catch {
    return undefined;
  }
}

const valueOf = (db: DatabaseSync, table: "ItemTable" | "cursorDiskKV", key: string): string | undefined => {
  const value = db.prepare(`select cast(value as text) as value from ${table} where key = ?`).get(key)?.value;
  return typeof value === "string" ? value : undefined;
};

/** Lists chats from one of the places that name them. Later ones only add to what is known. */
function addHeads(heads: Map<string, Head>, entries: unknown, folders: Map<string, string>, own?: string): void {
  for (const entry of Array.isArray(entries) ? entries.filter(isObject) : []) {
    if (typeof entry.composerId !== "string" || entry.isBestOfNSubcomposer === true) continue;
    const { id, uri } = isObject(entry.workspaceIdentifier) ? entry.workspaceIdentifier : ({} as Json);
    const cwd = (typeof uri?.fsPath === "string" && uri.fsPath) || folders.get(String(id)) || own;
    const known = heads.get(entry.composerId);
    heads.set(entry.composerId, {
      id: entry.composerId,
      updated: millis(entry.lastUpdatedAt) ?? millis(entry.createdAt) ?? 0,
      ...(typeof entry.name === "string" && entry.name !== "" ? { title: entry.name } : {}),
      ...(cwd ? { cwd } : {}),
      ...known,
    });
  }
}

/**
 * The chats of the editor. Their index moved twice: each folder had its own in
 * 2025, then one list covered them all, and since version 3.24 that is a table.
 * Chats were not always moved along, so all three are read.
 */
export async function listIde(): Promise<SessionRef[]> {
  const user = userFolder();
  const path = join(user, "globalStorage", "state.vscdb");
  if (!existsSync(path)) return [];
  const folders = new Map<string, string>();
  const old: { entries: unknown; cwd: string | undefined }[] = [];
  for (const id of await readdir(join(user, "workspaceStorage")).catch(() => [])) {
    const dir = join(user, "workspaceStorage", id);
    const cwd = folderOf(parseObject(await readFile(join(dir, "workspace.json"), "utf8").catch(() => "")).folder);
    if (cwd) folders.set(id, cwd);
    if (!existsSync(join(dir, "state.vscdb"))) continue;
    try {
      const entries = withDatabase(join(dir, "state.vscdb"), (db) => parseObject(valueOf(db, "ItemTable", "composer.composerData")).allComposers);
      old.push({ entries, cwd });
    } catch {
      // A folder whose index is broken hides only its own old chats.
    }
  }
  return withDatabase(path, (db) => {
    const heads = new Map<string, Head>();
    const hidden = new Set<string>();
    if (db.prepare("select 1 from sqlite_master where type = 'table' and name = 'composerHeaders'").get()) {
      for (const row of db.prepare("select composerId, isSubagent, lastUpdatedAt, createdAt, cast(value as text) as value from composerHeaders").all()) {
        if (row.isSubagent) hidden.add(String(row.composerId));
        addHeads(heads, [{ lastUpdatedAt: row.lastUpdatedAt, createdAt: row.createdAt, ...parseObject(row.value), composerId: row.composerId }], folders);
      }
    }
    addHeads(heads, parseObject(valueOf(db, "ItemTable", "composer.composerHeaders")).allComposers, folders);
    for (const { entries, cwd } of old) addHeads(heads, entries, folders, cwd);

    const newest = [...heads.values()].sort((a, b) => b.updated - a.updated);
    const sample = db.prepare("select cast(value as text) as value from cursorDiskKV where key >= ? and key < ? and value is not null limit 1");
    const refs: SessionRef[] = [];
    for (const head of newest) {
      if (refs.length === 200) break;
      // Most entries are chats that were opened and never used.
      const bubble = sample.get(`bubbleId:${head.id}:`, `bubbleId:${head.id};`);
      if (!bubble) continue;
      const data = parseObject(valueOf(db, "cursorDiskKV", `composerData:${head.id}`));
      for (const child of Array.isArray(data.subagentComposerIds) ? data.subagentComposerIds : []) hidden.add(String(child));
      const title = head.title ?? (data.name ? String(data.name) : undefined);
      refs.push({
        id: head.id,
        harness: "cursor",
        path,
        ...(head.cwd ? { cwd: head.cwd } : {}),
        ...(title ? { title } : {}),
        updated: head.updated,
        // Messages had no time of their own in 2025.
        fidelity: { time: parseObject(bubble.value).createdAt !== undefined, output: true, hunks: true, agents: true },
      });
    }
    return refs.filter((ref) => !hidden.has(ref.id));
  });
}

/** The lines an edit changed, from whichever record of it there is. */
function changeOf(db: DatabaseSync, result: Json, extra: Json, isNew: boolean): NonNullable<Call["change"]> {
  if (Array.isArray(result.diff?.chunks)) {
    const hunks = result.diff.chunks.map((chunk: Json) => parseDiffLines(String(chunk.diffString ?? "").split("\n")));
    return { op: isNew ? "create" : "modify", hunks };
  }
  const before = valueOf(db, "cursorDiskKV", String(result.beforeContentId));
  const after = valueOf(db, "cursorDiskKV", String(result.afterContentId));
  if (before !== undefined && after !== undefined) return { op: before === "" ? "create" : "modify", hunks: diffHunks(before, after) };
  const shown: Json[] = Array.isArray(extra.precomputedDiff?.lines) ? extra.precomputedDiff.lines : [];
  // Cursor compares a new file with one empty line.
  const lines = shown.filter((line) => !(isNew && line.type === "removed"));
  const signs: Record<string, "+" | "-"> = { added: "+", removed: "-" };
  const hunk = lines.map((line) => ({ op: signs[String(line.type)] ?? (" " as const), text: String(line.content ?? "") }));
  return { op: isNew ? "create" : "modify", hunks: hunk.length > 0 ? [hunk] : [] };
}

/** Reads the tool call of a message, with its result. */
function callOf(db: DatabaseSync, tool: Json, created: Set<string>): Call {
  const params = parseObject(tool.params);
  const input = { ...parseObject(tool.rawArgs), ...params };
  const result = parseObject(tool.result);
  const extra: Json = isObject(tool.additionalData) ? tool.additionalData : {};
  const name = String(tool.name);
  const ok = tool.status === "completed" ? true : tool.status === "error" || tool.status === "cancelled" ? false : undefined;
  const call: Call = { name, input, ...(ok === undefined ? {} : { ok }) };
  if (result.rejected === true || tool.userDecision === "rejected") call.denied = true;
  if (typeof result.output === "string") call.output = result.output;
  // Cursor leaves the exit code out when a command worked.
  const exit = result.exitCode ?? result.exitCodeV2 ?? (extra.status === "success" ? 0 : undefined);
  if (typeof exit === "number") call.exit = exit;
  const hits = extra.totalMatches ?? result.numResults;
  if (typeof hits === "number") call.hits = hits;
  const child = result.agentId ?? extra.subagentComposerId;
  if (typeof child === "string") call.child = child;
  if (/^edit_file/.test(name)) {
    const path = String(input.relativeWorkspacePath ?? input.target_file ?? "");
    const fresh = [...created].find((file) => path !== "" && (file === path || file.endsWith(`/${path}`)));
    if (fresh) created.delete(fresh);
    call.change = changeOf(db, result, extra, fresh !== undefined);
  }
  return call;
}

/** Reads a chat, and the chats of its subagents where they were started. */
function chatEvents(db: DatabaseSync, chat: string, agent: { agent: string; parent?: string }, seen = new Set<string>()): RawEvent[] {
  if (seen.has(chat)) return [];
  seen.add(chat);
  const data = parseObject(valueOf(db, "cursorDiskKV", `composerData:${chat}`));
  const headers: Json[] = Array.isArray(data.fullConversationHeadersOnly) ? data.fullConversationHeadersOnly : [];
  const order = new Map(headers.map((header, index) => [String(header.bubbleId), index]));
  const prefix = `bubbleId:${chat}:`;
  const bubbles = db
    .prepare("select key, cast(value as text) as value from cursorDiskKV where key >= ? and key < ? and value is not null")
    .all(prefix, `bubbleId:${chat};`)
    .map((row) => ({ id: String(row.key).slice(prefix.length), bubble: parseObject(row.value) }))
    .map((row) => ({ ...row, t: millis(row.bubble.createdAt) }))
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || (a.t ?? 0) - (b.t ?? 0));
  // With only some of the times, the rest would end up in the wrong place.
  const timed = bubbles.every(({ t }) => t !== null);
  const created = new Set<string>((Array.isArray(data.newlyCreatedFiles) ? data.newlyCreatedFiles : []).map((file: Json) => String(file?.uri?.path ?? "")));
  const events: RawEvent[] = [];
  const useModel = (model: unknown) => {
    if (typeof model === "string" && model !== "" && model !== "default") events.push({ kind: "meta", model, agent: agent.agent });
  };
  useModel(data.modelConfig?.modelName);
  for (const { id, bubble, t: time } of bubbles) {
    const common = { id, ...agent, t: timed ? time : null };
    const text = String(bubble.text ?? "").trim();
    if (bubble.type === 1) {
      if (text !== "" && agent.agent === "main") events.push({ ...common, kind: "prompt", text });
      continue;
    }
    useModel(bubble.modelInfo?.modelName);
    if (bubble.capabilityType === 30 || bubble.thinking?.text || bubble.allThinkingBlocks?.length > 0) {
      const ms = bubble.thinkingDurationMs;
      events.push({ ...common, id: `${id}.t`, ...(typeof ms === "number" ? { ms } : {}), kind: "think" });
    }
    if (text !== "") events.push({ ...common, kind: "say", text });
    if (!isObject(bubble.toolFormerData)) continue;
    const call = callOf(db, bubble.toolFormerData, created);
    const made = callEvents(call, { ...common, id: `${id}.1` });
    if (!call.child) {
      events.push(...made);
      continue;
    }
    const inner = chatEvents(db, call.child, { agent: call.child, parent: agent.agent }, seen);
    const end = inner.flatMap((event) => (event.kind === "meta" ? [] : [event.t])).at(-1) ?? common.t;
    for (const event of made) {
      if (event.kind === "agent" && event.op === "finished") events.push({ ...event, t: end });
      else events.push(event, ...inner);
    }
  }
  return events;
}

export const readIde = (ref: SessionRef): RawEvent[] => withDatabase(ref.path, (db) => chatEvents(db, ref.id, { agent: "main" }));

/** When a database last changed, which its log knows first. */
export async function changedAt(path: string): Promise<number> {
  const times = await Promise.all([path, `${path}-wal`].map((file) => stat(file).then((info) => info.mtimeMs, () => 0)));
  return Math.max(...times);
}
