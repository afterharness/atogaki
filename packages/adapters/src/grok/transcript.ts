import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { RawEvent, SessionRef } from "../adapter.js";
import {
  countHunks,
  hostOf,
  isObject,
  millis,
  parseObject,
  parsePatch,
  peek,
  readJsonl,
  replaceHunk,
  summarize,
  toLines,
  type Json,
} from "../util.js";

/** Grok Build's own folder; honors its override variable. */
export const grokFolder = () => process.env.GROK_HOME || join(homedir(), ".grok");

const objectIn = async (path: string): Promise<Json> => parseObject(await readFile(path, "utf8").catch(() => ""));

const textIn = (content: unknown): string =>
  (Array.isArray(content) ? content : [content])
    .flatMap((part: unknown) => {
      const text = isObject(part) ? (isObject(part.content) ? part.content.text : part.text) : undefined;
      return typeof text === "string" ? [text] : [];
    })
    .join("\n");

/** What a person typed, without the context that Grok Build puts around it for forks and subagents. */
const promptText = (text: string): string => {
  const own = text.replace(/<(fork|resume)-context>[\s\S]*?<\/\1-context>/g, "").trim();
  return own.startsWith("<system-reminder>") ? "" : own;
};

/** The parts of a result that mean a tool worked, for those whose status does not say when one did not. */
const WORKED: Record<string, string[]> = {
  ReadFile: ["FileContent", "ImageContent", "PdfPageImages"],
  SearchReplace: ["EditsApplied"],
  ListDir: ["Content"],
  WebFetch: ["Content"],
  ApplyPatch: ["Success"],
};

/** A call, as far as its rows have told. */
interface Call {
  id: string;
  name: string;
  args: Json;
  t: number | null;
  /** The last row about it, with its status and result. */
  end?: { update: Json; t: number | null };
  child?: string;
  childEnd?: { ok: boolean; t: number | null };
}

/** Lines that an edit changed, with the unchanged ones around it that Grok Build kept. */
function editHunks(args: Json, raw: Json) {
  const details: Json[] = Array.isArray(raw.EditsApplied?.edits?.details) ? raw.EditsApplied.edits.details : [];
  const around = ({ context_before: before = "", line_prefix: prefix = "", context_after: after = "" }: Json, text: unknown) =>
    `${before}${prefix}${text ?? ""}${after === "" ? "" : `${String(after).startsWith("\n") ? "" : "\n"}${after}`}`;
  if (details.length > 0) return details.map((detail) => replaceHunk(around(detail, detail.old_string), around(detail, detail.new_string)));
  return [replaceHunk(String(args.old_string ?? ""), String(args.new_string ?? ""))];
}

/** Translates one tool call. Names are those of Grok Build's own list of tools. */
function callEvents(call: Call, who: { agent: string; parent?: string }, outcome: Json | undefined): RawEvent[] {
  const { args, name, end } = call;
  const raw: Json = isObject(end?.update.rawOutput) ? end.update.rawOutput : {};
  const good = WORKED[String(raw.type)];
  const failed = end !== undefined && (end.update.status === "failed" || (good !== undefined && !good.some((key) => key in raw)));
  const ms = typeof outcome?.duration_ms === "number" ? outcome.duration_ms : end && end.t !== null && call.t !== null ? Math.max(0, end.t - call.t) : undefined;
  const own = { id: call.id, ...who, t: call.t };
  const common = { ...own, ...(ms === undefined ? {} : { ms }), ...(end ? { ok: !failed } : {}) };
  const path = String(args.target_file ?? args.file_path ?? args.path ?? "");
  if (/^(permission_rejected|permission_cancelled|hook_denied)$/.test(String(outcome?.outcome))) {
    return [{ ...common, ok: false, kind: "gate", op: "denied", what: String(args.command ?? "") || path || summarize(args) || name }];
  }
  switch (name) {
    case "run_terminal_command": {
      const { ok, ...rest } = common;
      const exit = raw.exit_code;
      const settled = typeof exit === "number" ? { exit, ok: exit === 0 } : ok === undefined ? {} : { ok };
      return [{ ...rest, ...settled, kind: "shell", command: String(args.command ?? ""), ...(end ? { output: textIn(end.update.content) } : {}) }];
    }
    case "read_file":
    case "hashline_read":
      return [{ ...common, kind: "read", path }];
    case "list_dir":
      return [{ ...common, kind: "search", query: String(args.target_directory ?? ".") }];
    case "grep":
    case "hashline_grep":
    case "web_search": {
      const hits = typeof raw.match_count === "number" ? { hits: raw.match_count } : {};
      return [{ ...common, ...hits, kind: "search", query: String(args.pattern ?? args.query ?? "") }];
    }
    case "web_fetch":
      return [{ ...common, kind: "net", method: "GET", host: hostOf(String(args.url ?? "")) }];
    case "write":
    case "search_replace": {
      // A rejected edit changed nothing.
      if (failed) return [];
      const created = name === "write" || args.old_string === "";
      const hunks = name === "write" ? [toLines("+", String(args.content ?? args.contents ?? ""))] : editHunks(args, raw);
      return [{ ...common, kind: "edit", path, op: created ? "create" : "modify", ...countHunks(hunks), hunks }];
    }
    case "apply_patch":
      if (failed) return [];
      return parsePatch(String(args.patch ?? args.input ?? "")).map((file, index) => ({
        ...common,
        id: `${call.id}.${index + 1}`,
        kind: "edit",
        path: file.path,
        op: file.op,
        ...countHunks(file.hunks),
        hunks: file.hunks,
      }));
    case "todo_write": {
      // What was asked for can be only the tasks that changed.
      const todos: Json[] = [raw.TodosUpdated?.todos, args.todos].find(Array.isArray)?.filter((todo: unknown) => isObject(todo) && typeof todo.content === "string") ?? [];
      if (todos.length === 0) break;
      const done = todos.filter((todo) => todo.status === "completed").length;
      return [{ ...common, kind: "plan", tasks: todos.map((todo) => todo.content), done, total: todos.length }];
    }
    case "spawn_subagent":
    case "task": {
      const about = { kind: "agent" as const, role: String(args.description ?? args.subagent_type ?? "agent"), ...(call.child ? { child: call.child } : {}) };
      const spawned: RawEvent = { ...own, ...about, op: "spawned" };
      // One in the background goes on after its call has returned, so its own end counts.
      const ended = call.childEnd ?? (end && args.background !== true ? { ok: !failed, t: end.t } : undefined);
      if (!ended) return [spawned];
      return [spawned, { ...own, ...about, id: `${call.id}.end`, t: ended.t ?? own.t, ok: ended.ok, op: "finished" }];
    }
  }
  const served = name === "use_tool" && typeof args.tool_name === "string" ? args.tool_name : name;
  const mcp = /^(?:mcp__)?(.+?)__(.+)$/.exec(served);
  const input = name === "use_tool" ? (args.tool_input ?? args) : args;
  return [{ ...common, kind: "tool", name: mcp ? `${mcp[1]}: ${mcp[2]}` : served, summary: summarize(input) }];
}

/**
 * Reads one session's folder. Text arrives in pieces, which are put together
 * again, and a call is spread over rows that add to each other.
 */
export async function readTranscript(path: string, who: { agent: string; parent?: string } = { agent: "main" }, seen = new Set<string>()): Promise<RawEvent[]> {
  if (seen.has(path)) return [];
  seen.add(path);
  const outcomes = new Map<string, Json>();
  for await (const row of rowsOf(join(dirname(path), "events.jsonl"))) {
    if (row.type === "tool_completed") outcomes.set(String(row.tool_call_id), row);
  }
  type Item = { kind: "text"; of: "prompt" | "say" | "think"; id: string; text: string; t: number | null; last: number | null; key: string } | { kind: "call"; call: Call } | { kind: "model"; model: string };
  let items: Item[] = [];
  const calls = new Map<string, Call>();
  /** Where each prompt starts, for going back to it. */
  const prompts = new Map<number, number>();
  const prefix = who.agent === "main" ? "" : `${who.agent}.`;
  let count = 0;
  for await (const row of rowsOf(path)) {
    const update: Json = isObject(row.params?.update) ? row.params.update : {};
    const meta: Json = isObject(row.params?._meta) ? row.params._meta : {};
    const seconds = typeof row.timestamp === "number" && row.timestamp < 1e11 ? row.timestamp * 1000 : row.timestamp;
    const t = millis(meta.agentTimestampMs) ?? millis(seconds);
    const kind = update.sessionUpdate;
    const of = kind === "user_message_chunk" ? "prompt" : kind === "agent_message_chunk" ? "say" : kind === "agent_thought_chunk" ? "think" : undefined;
    if (of) {
      const index = update._meta?.promptIndex;
      const key = `${of} ${of === "prompt" ? index : meta.promptId}`;
      const open = items.at(-1);
      if (open?.kind === "text" && open.key === key) {
        open.text += textIn(update.content);
        open.last = t;
        continue;
      }
      if (of === "prompt") {
        prompts.set(typeof index === "number" ? index : prompts.size, items.length);
        if (typeof update._meta?.modelId === "string") items.push({ kind: "model", model: update._meta.modelId });
      }
      items.push({ kind: "text", of, id: `${prefix}u${++count}`, text: textIn(update.content), t, last: t, key });
    } else if (kind === "tool_call") {
      const known = calls.get(String(update.toolCallId));
      if (known) continue;
      const name = update._meta?.["x.ai/tool"]?.name ?? update.title;
      const call: Call = { id: `${prefix}u${++count}`, name: String(name), args: isObject(update.rawInput) ? update.rawInput : {}, t };
      calls.set(String(update.toolCallId), call);
      items.push({ kind: "call", call });
    } else if (kind === "tool_call_update") {
      const call = calls.get(String(update.toolCallId));
      if (!call) continue;
      if (isObject(update.rawInput)) {
        // The name that Grok Build has for the tool in its own code.
        const { variant: _variant, ...args } = update.rawInput;
        call.args = { ...call.args, ...args };
      }
      if (update.status === "completed" || update.status === "failed") call.end = { update, t };
    } else if (kind === "subagent_spawned") {
      const open = [...calls.values()].filter((call) => /^(spawn_subagent|task)$/.test(call.name) && !call.child);
      const call = open.find(({ args }) => args.description === update.description) ?? open.at(-1);
      if (call) call.child = String(update.child_session_id);
    } else if (kind === "subagent_finished") {
      const call = [...calls.values()].find(({ child }) => child === update.child_session_id);
      if (call) call.childEnd = { ok: update.status === "completed", t };
    } else if (kind === "rewind_marker") {
      // Going back to a prompt takes it away too. One that is not there takes nothing.
      const start = prompts.get(Number(update.target_prompt_index));
      if (start !== undefined) items = items.slice(0, start);
      for (const [index, at] of prompts) if (at >= items.length) prompts.delete(index);
    }
  }

  const events: RawEvent[] = [];
  for (const item of items) {
    if (item.kind === "model") events.push({ kind: "meta", model: item.model, agent: who.agent });
    else if (item.kind === "call") {
      const id = [...calls].find(([, call]) => call === item.call)?.[0] ?? "";
      const made = callEvents(item.call, who, outcomes.get(id));
      events.push(...made.slice(0, 1));
      if (item.call.child) {
        const child = await findTranscript(item.call.child, path);
        if (child) events.push(...(await readTranscript(child, { agent: item.call.child, parent: who.agent }, seen)));
      }
      events.push(...made.slice(1));
    } else if (item.of === "think") {
      events.push({ id: item.id, ...who, t: item.t, ...(item.t !== null && item.last !== null && item.last > item.t ? { ms: item.last - item.t } : {}), kind: "think" });
    } else {
      const text = item.of === "prompt" ? promptText(item.text) : item.text.trim();
      if (text !== "" && (item.of === "say" || who.agent === "main")) events.push({ id: item.id, ...who, t: item.t, kind: item.of, text });
    }
  }
  return events;
}

/** The rows of a file, or none when it is not there. */
async function* rowsOf(path: string): AsyncGenerator<Json> {
  if (await stat(path).then((info) => info.isFile(), () => false)) yield* readJsonl(path);
}

/** Finds a session by its id: next to another one, or else in any folder. */
export async function findTranscript(id: string, near?: string): Promise<string | undefined> {
  if (!/^[\w.-]+$/.test(id)) return undefined;
  const root = near ? dirname(dirname(dirname(near))) : join(grokFolder(), "sessions");
  const groups = [...(near ? [basename(dirname(dirname(near)))] : []), ...(await readdir(root).catch(() => []))];
  for (const group of groups) {
    const path = join(root, group, id, "updates.jsonl");
    if (await stat(path).then((info) => info.isFile(), () => false)) return path;
  }
  return undefined;
}

/** The folder a session ran in. Groups of sessions are named after it, unless the name got too long. */
async function folderOf(path: string, summary: Json): Promise<string | undefined> {
  if (typeof summary.info?.cwd === "string" && summary.info.cwd !== "") return summary.info.cwd;
  const group = dirname(dirname(path));
  const marker = (await readFile(join(group, ".cwd"), "utf8").catch(() => "")).trim();
  if (marker !== "") return marker;
  try {
    const name = decodeURIComponent(basename(group));
    return isAbsolute(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/** Opens a session of the CLI; null when the file is not one. */
export async function openTranscript(path: string): Promise<SessionRef | null> {
  const { head } = await peek(path);
  const isUpdate = (row: Json) => /^(_x\.ai\/)?session\/update$/.test(String(row.method)) || (row.method === undefined && isObject(row.params?.update));
  const first = head.find(isUpdate);
  if (!first || first !== head[0]) return null;
  const summary = await objectIn(join(dirname(path), "summary.json"));
  const prompt = head
    .filter((row) => row.params?.update?.sessionUpdate === "user_message_chunk")
    .map((row) => promptText(textIn(row.params.update.content)))
    .find((text) => text !== "");
  const title = summary.generated_title || summary.session_summary || prompt?.split("\n")[0]?.slice(0, 80);
  const cwd = await folderOf(path, summary);
  const id = summary.info?.id ?? first.params?.sessionId ?? basename(dirname(path));
  return { id: String(id), harness: "grok", path, ...(cwd ? { cwd } : {}), ...(title ? { title: String(title) } : {}), updated: (await stat(path)).mtimeMs };
}

/** The sessions that a person started with the CLI, newest first. */
export async function listTranscripts(): Promise<SessionRef[]> {
  const root = join(grokFolder(), "sessions");
  const found: { path: string; updated: number }[] = [];
  for (const group of await readdir(root).catch(() => [])) {
    for (const id of await readdir(join(root, group)).catch(() => [])) {
      const path = join(root, group, id, "updates.jsonl");
      const info = await stat(path).catch(() => null);
      if (info?.isFile()) found.push({ path, updated: info.mtimeMs });
    }
  }
  const refs: SessionRef[] = [];
  for (const { path } of found.sort((a, b) => b.updated - a.updated)) {
    if (refs.length === 200) break;
    const { session_kind: kind } = await objectIn(join(dirname(path), "summary.json"));
    const ref = String(kind).startsWith("subagent") ? null : await openTranscript(path);
    if (ref) refs.push(ref);
  }
  return refs;
}
