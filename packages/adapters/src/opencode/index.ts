import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Adapter, RawEvent, SessionRef } from "../adapter.js";
import {
  countHunks,
  hostOf,
  isObject,
  millis,
  parsePatch,
  parseUnified,
  replaceHunk,
  summarize,
  toLines,
  type Json,
} from "../util.js";

const database = () =>
  join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "opencode", "opencode.db");

/**
 * Runs `use` on the database, opened read-only, and always closes it.
 * SQLite is loaded on first use so that Node's notice about it only appears
 * for people who have OpenCode.
 */
function withDatabase<T>(path: string, use: (db: DatabaseSync) => T): T {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** One action in either storage format, before translation. */
interface Call {
  id: string;
  agent: string;
  name: string;
  input: Json;
  output: string;
  meta: Json;
  ok: boolean;
  start: number | null;
  end: number | null;
}

/** Edits as OpenCode saved them, or failing that as the model asked for them. */
function editEvents(call: Call, common: Common): RawEvent[] {
  const { input, meta } = call;
  const edit = (path: unknown, op: "create" | "modify" | "delete" | "rename", hunks: ReturnType<typeof parseUnified>, index: number): RawEvent => ({
    ...common,
    id: `${call.id}.${index + 1}`,
    kind: "edit",
    path: String(path),
    op,
    ...countHunks(hunks),
    hunks,
  });
  if (Array.isArray(meta.files) && meta.files.length > 0) {
    return meta.files.filter(isObject).map((file, index) => {
      const status = String(file.status ?? file.type ?? "");
      const op = /^add/.test(status) ? "create" : /^delet/.test(status) ? "delete" : /^(mov|renam)/.test(status) ? "rename" : "modify";
      return edit(file.file ?? file.filePath ?? file.relativePath, op, parseUnified(String(file.patch ?? file.diff ?? "")), index);
    });
  }
  const patch = input.patchText ?? input.patch;
  if (typeof patch === "string") return parsePatch(patch).map((file, index) => edit(file.path, file.op, file.hunks, index));
  const path = input.filePath ?? input.path;
  if (typeof input.content === "string") {
    return [edit(path, meta.exists === true ? "modify" : "create", [toLines("+", input.content)], 0)];
  }
  const diff = meta.diff ?? meta.filediff?.patch;
  const hunks = typeof diff === "string" ? parseUnified(diff) : [replaceHunk(String(input.oldString ?? ""), String(input.newString ?? ""))];
  return [edit(path, "modify", hunks, 0)];
}

interface Common {
  id: string;
  agent: string;
  t: number | null;
  ms?: number;
  ok: boolean;
}

/** Translates one tool call. Tool names changed between versions; both are known. */
function callEvents(call: Call): RawEvent[] {
  const { input, meta, name } = call;
  const common: Common = {
    id: call.id,
    agent: call.agent,
    t: call.start,
    ...(call.start !== null && call.end !== null ? { ms: call.end - call.start } : {}),
    ok: call.ok,
  };
  switch (name) {
    case "read":
      return [{ ...common, kind: "read", path: String(input.path ?? input.filePath ?? "") }];
    case "grep":
    case "glob": {
      const hits = meta.matches ?? meta.count;
      return [{ ...common, kind: "search", query: String(input.pattern ?? ""), ...(typeof hits === "number" ? { hits } : {}) }];
    }
    case "websearch":
    case "codesearch":
      return [{ ...common, kind: "search", query: String(input.query ?? "") }];
    case "webfetch":
      return [{ ...common, kind: "net", method: "GET", host: hostOf(String(input.url ?? "")) }];
    case "bash":
    case "shell": {
      const exit = typeof meta.exit === "number" ? { exit: meta.exit, ok: meta.exit === 0 } : {};
      const cwd = typeof input.workdir === "string" ? { cwd: input.workdir } : {};
      return [{ ...common, ...exit, ...cwd, kind: "shell", command: String(input.command ?? ""), output: call.output }];
    }
    case "patch":
    case "apply_patch":
    case "edit":
    case "write":
      // A rejected edit changed nothing.
      return call.ok ? editEvents(call, common) : [];
    case "todowrite": {
      const todos: Json[] = Array.isArray(input.todos) ? input.todos : [];
      const { ok: _ok, ...rest } = common;
      const done = todos.filter((todo) => todo.status === "completed").length;
      return [{ ...rest, kind: "plan", tasks: todos.map((todo) => String(todo.content)), done, total: todos.length }];
    }
    case "task": {
      const child = meta.sessionId ?? meta.sessionID;
      const role = String(input.description ?? input.subagent_type ?? "agent");
      const about = { kind: "agent" as const, role, ...(child ? { child: String(child) } : {}) };
      const { ms: _ms, ok, ...rest } = common;
      return [
        { ...rest, ...about, op: "spawned" },
        { ...rest, ...about, id: `${call.id}.end`, t: call.end ?? call.start, ok, op: "finished" },
      ];
    }
    default:
      return [{ ...common, kind: "tool", name, summary: summarize(input) }];
  }
}

const parse = (text: unknown): Json => {
  try {
    const value: unknown = JSON.parse(String(text));
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
};

const contentText = (content: unknown): string =>
  Array.isArray(content) ? content.flatMap((part: Json) => (typeof part?.text === "string" ? [part.text] : [])).join("\n") : "";

/** Reads a session and its subagent sessions out of the database. */
function databaseEvents(db: DatabaseSync, session: string, agent: string): RawEvent[] {
  const events: RawEvent[] = [];
  const messages = db.prepare("select id, type, time_created, data from session_message where session_id = ? order by seq").all(session);
  const parts = db.prepare("select type, call_id, time_created, data from session_part where message_id = ? order by ordinal");
  for (const message of messages) {
    const data = parse(message.data);
    const id = String(message.id);
    const t = millis(message.time_created);
    if (message.type === "user" && agent === "main" && String(data.text ?? "").trim() !== "") {
      events.push({ id, agent, t, kind: "prompt", text: String(data.text).trim() });
    }
    if (message.type !== "assistant") continue;
    if (data.model?.id) events.push({ kind: "meta", model: String(data.model.id) });
    for (const [index, row] of parts.all(id).entries()) {
      const part = parse(row.data);
      const start = millis(part.time?.ran ?? part.time?.created) ?? millis(row.time_created);
      const end = millis(part.time?.completed);
      const own = { id: `${id}.${index + 1}`, agent, t: start };
      if (row.type === "text" && String(part.text ?? "").trim() !== "") {
        events.push({ ...own, kind: "say", text: String(part.text) });
      } else if (row.type === "reasoning") {
        events.push({ ...own, kind: "think", ...(start !== null && end !== null ? { ms: end - start } : {}) });
      } else if (row.type === "tool") {
        const state: Json = isObject(part.state) ? part.state : {};
        events.push(
          ...callEvents({
            id: own.id,
            agent,
            name: String(part.name),
            input: isObject(state.input) ? state.input : {},
            output: contentText(state.content),
            meta: isObject(state.metadata) ? state.metadata : {},
            ok: state.status !== "error",
            start,
            end,
          }),
        );
      }
    }
  }
  const children = db.prepare("select id, title, agent, time_created, time_updated from session_v2 where parent_id = ? order by time_created").all(session);
  for (const child of children) {
    const name = String(child.id);
    if (!events.some((event) => event.kind === "agent" && event.child === name)) {
      const about = { kind: "agent" as const, role: String(child.title ?? child.agent ?? "agent"), child: name, agent };
      events.push({ ...about, id: `${name}.start`, t: millis(child.time_created), op: "spawned" });
      events.push({ ...about, id: `${name}.end`, t: millis(child.time_updated), op: "finished" });
    }
    events.push(...databaseEvents(db, name, name).filter((event) => event.kind !== "meta"));
  }
  return events;
}

/** Reads the JSON that `opencode export` wrote before version 2. */
function exportEvents(data: Json): RawEvent[] {
  const events: RawEvent[] = [];
  const messages: Json[] = Array.isArray(data.messages) ? data.messages.filter(isObject) : [];
  for (const [index, { info = {}, parts = [] }] of messages.entries()) {
    const id = String(info.id ?? `m${index + 1}`);
    const t = millis(info.time?.created);
    if (info.modelID) events.push({ kind: "meta", model: String(info.modelID) });
    for (const [at, part] of (parts as Json[]).entries()) {
      const own = { id: `${id}.${at + 1}`, agent: "main", t: millis(part.time?.start) ?? t };
      const end = millis(part.time?.end);
      if (part.type === "text" && String(part.text ?? "").trim() !== "") {
        if (part.synthetic) continue;
        events.push({ ...own, kind: info.role === "user" ? "prompt" : "say", text: String(part.text).trim() });
      } else if (part.type === "reasoning") {
        events.push({ ...own, kind: "think", ...(own.t !== null && end !== null ? { ms: end - own.t } : {}) });
      } else if (part.type === "tool") {
        const state: Json = isObject(part.state) ? part.state : {};
        events.push(
          ...callEvents({
            id: own.id,
            agent: "main",
            name: String(part.tool),
            input: isObject(state.input) ? state.input : {},
            output: String(state.output ?? state.error ?? ""),
            meta: isObject(state.metadata) ? state.metadata : {},
            ok: state.status !== "error",
            start: millis(state.time?.start) ?? own.t,
            end: millis(state.time?.end),
          }),
        );
      }
    }
  }
  return events;
}

/**
 * OpenCode: sessions in a SQLite database, read without changing it. Exports
 * from version 1 can be opened as files. Subagents are sessions of their own
 * that point at the one that started them.
 */
export const opencode: Adapter = {
  id: "opencode",
  name: "OpenCode",
  fidelity: { time: true, output: true, hunks: true, agents: true },

  async list() {
    const path = database();
    if (!(await stat(path).then((info) => info.isFile(), () => false))) return [];
    return withDatabase(path, (db) =>
      db
        .prepare(
          `select id, directory, title, time_updated from session_v2
           where parent_id is null and exists (select 1 from session_message where session_id = session_v2.id and type = 'assistant')
           order by time_updated desc limit 200`,
        )
        .all()
        .map(
          (row): SessionRef => ({
            id: String(row.id),
            harness: "opencode",
            path,
            cwd: String(row.directory),
            ...(row.title ? { title: String(row.title) } : {}),
            updated: Number(row.time_updated),
          }),
        ),
    );
  },

  async open(path) {
    if (!path.endsWith(".json")) return null;
    const data = parse(await readFile(path, "utf8"));
    if (!isObject(data.info) || !Array.isArray(data.messages) || typeof data.info.id !== "string") return null;
    const { id, directory, title, time } = data.info;
    return {
      id,
      harness: "opencode",
      path,
      ...(typeof directory === "string" ? { cwd: directory } : {}),
      ...(typeof title === "string" ? { title } : {}),
      updated: millis(time?.updated) ?? (await stat(path)).mtimeMs,
    };
  },

  async *read(ref) {
    yield* ref.path.endsWith(".json")
      ? exportEvents(parse(await readFile(ref.path, "utf8")))
      : withDatabase(ref.path, (db) => databaseEvents(db, ref.id, "main"));
  },
};
