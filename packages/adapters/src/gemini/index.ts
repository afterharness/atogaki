import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import type { Adapter, RawEvent, SessionRef } from "../adapter.js";
import {
  countHunks,
  hostOf,
  isObject,
  millis,
  parseObject,
  parseUnified,
  peek,
  readJsonl,
  replaceHunk,
  summarize,
  toLines,
  type Json,
} from "../util.js";

/** Gemini CLI's own folder; its override names the home folder around it. */
const geminiFolder = () => join(process.env.GEMINI_CLI_HOME || homedir(), ".gemini");

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  const parts: unknown[] = Array.isArray(content) ? content : [content];
  return parts.flatMap((part) => (typeof part === "string" ? [part] : isObject(part) && typeof part.text === "string" ? [part.text] : [])).join("\n");
};

/**
 * What a person typed, or an empty string. Gemini CLI saves its own context
 * and the summary of a compressed chat as user messages too, and does not
 * count slash commands as part of the conversation.
 */
function promptText(message: Json): string {
  const text = textOf(message.displayContent ?? message.content).trim();
  return /^([/?]|<(session_context|hook_context|state_snapshot)>)/.test(text) ? "" : text;
}

/**
 * Puts a session together from the records it was saved as. A message is saved
 * again when it changes, and the last one counts.
 *
 * Going back drops what came after that point. `$patch` records are left out:
 * they shorten what the model is sent again, by masking old output or dropping
 * messages, and the work in them still happened.
 */
function replay(records: Json[]): { header: Json; messages: Json[] } {
  let header: Json = {};
  const messages = new Map<string, Json>();
  const add = (list: unknown) => {
    for (const message of Array.isArray(list) ? list : []) {
      if (isObject(message) && typeof message.id === "string") messages.set(message.id, message);
    }
  };
  for (const record of records) {
    if (typeof record.$rewindTo === "string") {
      const ids = [...messages.keys()];
      for (const id of ids.slice(Math.max(0, ids.indexOf(record.$rewindTo)))) messages.delete(id);
    } else if (isObject(record.$set)) {
      const { messages: all, ...changes } = record.$set;
      if (Array.isArray(all)) messages.clear();
      add(all);
      header = { ...header, ...changes };
    } else if (typeof record.id === "string") {
      add([record]);
    } else if (typeof record.sessionId === "string") {
      const { messages: all, ...fields } = record;
      add(all);
      header = { ...header, ...fields };
    }
  }
  return { header, messages: [...messages.values()] };
}

/** Every record of a session file. Older ones are a single JSON object. */
async function readRecords(path: string): Promise<Json[]> {
  if (extname(path) === ".json") return [parseObject(await readFile(path, "utf8"))];
  const records: Json[] = [];
  for await (const record of readJsonl(path)) records.push(record);
  return records;
}

/**
 * Finds the folder a session ran in, which its file does not name. Gemini CLI
 * leaves the path in a marker next to the chats, and in a list of all projects.
 * Failing that, a folder is the right one when it has the hash in the file.
 */
async function projectRoot(path: string, header: Json): Promise<string | undefined> {
  const slot = dirname(dirname(path));
  const marker = await readFile(join(slot, ".project_root"), "utf8").catch(() => "");
  if (marker.trim() !== "") return marker.trim();
  const lists = [join(dirname(dirname(slot)), "projects.json"), join(geminiFolder(), "projects.json")];
  const known: [string, unknown][] = [];
  for (const list of lists) {
    const { projects } = parseObject(await readFile(list, "utf8").catch(() => ""));
    if (isObject(projects)) known.push(...Object.entries(projects));
  }
  const folders = [...known.map(([folder]) => folder), ...(Array.isArray(header.directories) ? header.directories.map(String) : [])];
  return (
    folders.find((folder) => createHash("sha256").update(folder).digest("hex") === header.projectHash) ??
    known.find(([, name]) => basename(dirname(path)) === "chats" && name === basename(slot))?.[0]
  );
}

/** Text that a tool gave back to the model. */
const resultText = (result: unknown): string =>
  (Array.isArray(result) ? result : [result])
    .flatMap((part: unknown) => {
      const response = isObject(part) ? part.functionResponse?.response : undefined;
      if (isObject(response)) return [String(response.output ?? response.error ?? "")];
      return [textOf(part)];
    })
    .filter((text) => text !== "")
    .join("\n");

/**
 * Takes a command's output and exit code out of the report the model gets.
 * The code is only in there when it is not zero.
 */
function shellResult(text: string): { output: string; exit?: number } {
  const start = /^(?:Output|Stdout): ?/m.exec(text);
  if (!start) return { output: text };
  const lines = text.slice(start.index + start[0].length).split("\n");
  let exit = 0;
  for (let line = lines.at(-1); line !== undefined; line = lines.at(-1)) {
    const code = /^Exit Code: (-?\d+)$/.exec(line)?.[1];
    if (code !== undefined) exit = Number(code);
    else if (!/^(Error: \(none\)|Stderr: \(empty\)|Exit Code: \(none\)|Signal: .*|Background PIDs: .*|Process Group PGID: .*)$/.test(line)) break;
    lines.pop();
  }
  const output = lines.join("\n");
  return { output: output === "(empty)" ? "" : output, exit };
}

/** Translates one tool call. It was saved when it finished, with its result. */
function callEvents(call: Json, own: { id: string; agent: string; parent?: string; t: number | null }): RawEvent[] {
  const args: Json = isObject(call.args) ? call.args : {};
  const shown: Json = isObject(call.resultDisplay) ? call.resultDisplay : {};
  const name = String(call.name);
  const output = resultText(call.result);
  const ended = millis(call.timestamp);
  const failed = call.status === "error" || call.status === "cancelled";
  const common = {
    ...own,
    ...(own.t !== null && ended !== null ? { ms: Math.max(0, ended - own.t) } : {}),
    ...(failed || call.status === "success" ? { ok: !failed } : {}),
  };
  if (call.status === "cancelled" && /User denied execution/.test(output)) {
    return [{ ...common, kind: "gate", op: "denied", what: String(args.command ?? "") || summarize(args) || name }];
  }
  const path = String(args.file_path ?? args.absolute_path ?? "");
  switch (name) {
    case "read_file":
      return [{ ...common, kind: "read", path }];
    case "read_many_files": {
      const files: unknown[] = Array.isArray(shown.files) ? shown.files : [];
      if (files.length === 0) break;
      return files.map((file, index) => ({ ...common, id: `${own.id}.${index + 1}`, kind: "read", path: String(file) }));
    }
    case "list_directory":
      return [{ ...common, kind: "search", query: String(args.dir_path ?? args.path ?? ".") }];
    case "glob":
    case "grep_search":
    case "search_file_content": {
      const hits = Array.isArray(shown.matches) ? { hits: shown.matches.length } : {};
      return [{ ...common, ...hits, kind: "search", query: String(args.pattern ?? "") }];
    }
    case "google_web_search":
      return [{ ...common, kind: "search", query: String(args.query ?? "") }];
    case "web_fetch": {
      const url = /https?:\/\/[^\s"'<>)]+/.exec(String(args.url ?? args.prompt ?? ""))?.[0];
      if (!url) break;
      return [{ ...common, kind: "net", method: "GET", host: hostOf(url) }];
    }
    case "run_shell_command": {
      const { output: text, exit } = shellResult(output);
      const { ok: _ok, ...rest } = common;
      const outcome = failed ? { ok: false } : exit === undefined ? {} : { ok: exit === 0 };
      const cwd = args.dir_path ?? args.directory;
      return [
        {
          ...rest,
          ...outcome,
          ...(exit === undefined || (failed && exit === 0) ? {} : { exit }),
          ...(typeof cwd === "string" && cwd !== "" ? { cwd } : {}),
          kind: "shell",
          command: String(args.command ?? ""),
          ...(call.result == null ? {} : { output: text }),
        },
      ];
    }
    case "write_file":
    case "replace": {
      // A rejected edit changed nothing.
      if (call.status !== "success") return [];
      const hunks =
        typeof shown.fileDiff === "string"
          ? parseUnified(shown.fileDiff)
          : name === "write_file"
            ? [toLines("+", String(args.content ?? ""))]
            : [replaceHunk(String(args.old_string ?? ""), String(args.new_string ?? ""))];
      const created = shown.isNewFile ?? (name === "write_file" || args.old_string === "");
      return [{ ...common, kind: "edit", path, op: created ? "create" : "modify", ...countHunks(hunks), hunks }];
    }
    case "write_todos": {
      const todos: Json[] = Array.isArray(args.todos) ? args.todos.filter(isObject) : [];
      const done = todos.filter((todo) => todo.status === "completed").length;
      return [{ ...common, kind: "plan", tasks: todos.map((todo) => String(todo.description)), done, total: todos.length }];
    }
    case "invoke_agent": {
      const about = { kind: "agent" as const, role: String(args.agent_name ?? "agent"), ...(call.agentId ? { child: String(call.agentId) } : {}) };
      const { ms: _ms, ok: _ok, ...start } = common;
      const spawned: RawEvent = { ...start, ...about, op: "spawned" };
      if (common.ok === undefined) return [spawned];
      return [spawned, { ...start, ...about, id: `${own.id}.end`, t: ended ?? own.t, ok: common.ok, op: "finished" }];
    }
  }
  const mcp = /^mcp_([^_]+)_(.+)$/.exec(name);
  return [{ ...common, kind: "tool", name: mcp ? `${mcp[1]}: ${mcp[2]}` : name, summary: summarize(args) }];
}

/** Reads one file, for the main agent or a subagent. What a subagent was told is not a prompt. */
async function* readFileEvents(path: string, agent: string): AsyncGenerator<RawEvent> {
  const who = { agent, ...(agent === "main" ? {} : { parent: "main" }) };
  for (const message of replay(await readRecords(path)).messages) {
    const id = agent === "main" ? String(message.id) : `${agent}.${message.id}`;
    const t = millis(message.timestamp);
    if (message.type === "user" && agent === "main") {
      const text = promptText(message);
      if (text !== "") yield { id, ...who, t, kind: "prompt", text };
    }
    if (message.type !== "gemini") continue;
    if (message.model) yield { kind: "meta", model: String(message.model), agent };
    for (const [index, thought] of (Array.isArray(message.thoughts) ? message.thoughts : []).entries()) {
      yield { id: `${id}.t${index + 1}`, ...who, t: millis(thought?.timestamp) ?? t, kind: "think" };
    }
    const text = textOf(message.content).trim();
    if (text !== "") yield { id, ...who, t, kind: "say", text };
    for (const [index, call] of (Array.isArray(message.toolCalls) ? message.toolCalls.filter(isObject) : []).entries()) {
      yield* callEvents(call, { ...who, id: `${id}.${index + 1}`, t });
    }
  }
}

/** Where the files of a session's subagents are. All of them are there, however deep they were started. */
const subagentFolder = (ref: SessionRef) => join(dirname(ref.path), ref.id);

/**
 * Gemini CLI: one file per session under `~/.gemini/tmp/<project>/chats`, as
 * JSONL, or as a single JSON object in older versions. Written from
 * the source of Gemini CLI 0.74.
 */
export const gemini: Adapter = {
  id: "gemini",
  name: "Gemini CLI",
  fidelity: { time: true, output: true, hunks: true, agents: true },

  async list() {
    const tmp = join(geminiFolder(), "tmp");
    const files = new Map<string, { path: string; updated: number }>();
    for (const slot of await readdir(tmp).catch(() => [])) {
      const chats = join(tmp, slot, "chats");
      const names = (await readdir(chats).catch(() => [])).filter((name) => /^session-.*\.jsonl?$/.test(name));
      // A session from an older version that was resumed has both files, and the JSONL one goes on.
      for (const name of names.sort()) {
        const path = join(chats, name);
        const info = await stat(path).catch(() => null);
        if (info) files.set(path.replace(/\.jsonl?$/, ""), { path, updated: info.mtimeMs });
      }
    }
    const newest = [...files.values()].sort((a, b) => b.updated - a.updated).slice(0, 200);
    const refs = await Promise.all(newest.map((file) => this.open(file.path).catch(() => null)));
    return refs.filter((ref) => ref !== null);
  },

  async open(path) {
    if (!/\.jsonl?$/.test(path)) return null;
    const { head, tail } = extname(path) === ".json" ? { head: await readRecords(path), tail: [] } : await peek(path);
    const first = head[0];
    if (typeof first?.sessionId !== "string" || typeof first.projectHash !== "string") return null;
    const { header, messages } = replay([...head, ...tail]);
    const prompt = messages.filter((message) => message.type === "user").map(promptText).find((text) => text !== "");
    const title = header.summary || prompt?.split("\n")[0]?.slice(0, 80);
    const cwd = await projectRoot(path, header);
    const ref: SessionRef = {
      id: first.sessionId,
      harness: "gemini",
      path,
      ...(cwd ? { cwd } : {}),
      ...(title ? { title: String(title) } : {}),
      updated: (await stat(path)).mtimeMs,
    };
    return ref;
  },

  async *read(ref) {
    yield* readFileEvents(ref.path, "main");
    const folder = subagentFolder(ref);
    const names = (await readdir(folder).catch(() => [])).filter((name) => /\.jsonl?$/.test(name));
    for (const name of names.sort()) yield* readFileEvents(join(folder, name), name.replace(/\.jsonl?$/, ""));
  },
};
