import type { DiffLine } from "@atogaki/schema";
import type { RawEvent } from "../adapter.js";
import { countHunks, hostOf, isObject, parsePatch, replaceHunk, summarize, toLines, type Json } from "../util.js";

/** One tool call from any of Cursor's stores, before translation. */
export interface Call {
  name: string;
  /** Arguments under the names that the store uses. */
  input: Json;
  /** Whether it worked; missing when the store does not say. */
  ok?: boolean;
  /** The person did not let it run, or took it back. */
  denied?: boolean;
  output?: string;
  exit?: number;
  hits?: number;
  /** What an edit did, when the store knows better than the arguments. */
  change?: { op: "create" | "modify"; hunks: DiffLine[][] };
  /** The subagent it started. */
  child?: string;
}

/** What all events of one call share. */
export interface Common {
  id: string;
  agent: string;
  parent?: string;
  t: number | null;
  ms?: number;
}

/** The first of these arguments that is a string with something in it. */
const pick = (input: Json, ...keys: string[]): string => String(keys.map((key) => input[key]).find((value) => typeof value === "string" && value !== "") ?? "");

const pathOf = (input: Json) => pick(input, "path", "targetFile", "target_file", "file_path", "relativeWorkspacePath");

/**
 * Translates one tool call. The same tool has up to three names: one that the
 * model calls it by, which the CLI and the transcripts use, and two that the
 * editor used for it over time.
 */
export function callEvents(call: Call, own: Common): RawEvent[] {
  const { name, input, ok } = call;
  if (name === "CallDynamicTool" && typeof input.toolName === "string") {
    const inner: Json = isObject(input.arguments) ? input.arguments : {};
    // The agent's own tools can be called this way too.
    if (input.namespace === "cursor") return callEvents({ ...call, name: input.toolName, input: inner }, own);
  }
  const common = { ...own, ...(ok === undefined ? {} : { ok }) };
  if (call.denied) return [{ ...own, ok: false, kind: "gate", op: "denied", what: pick(input, "command") || pathOf(input) || summarize(input) || name }];
  switch (name) {
    case "Shell":
    case "run_terminal_cmd":
    case "run_terminal_command_v2": {
      const cwd = pick(input, "working_directory", "cwd");
      return [
        {
          ...common,
          ...(call.exit === undefined ? {} : { exit: call.exit, ok: call.exit === 0 }),
          ...(cwd ? { cwd } : {}),
          kind: "shell",
          command: pick(input, "command"),
          ...(call.output === undefined ? {} : { output: call.output }),
        },
      ];
    }
    case "Read":
    case "read_file":
    case "read_file_v2":
      return [{ ...common, kind: "read", path: pathOf(input) }];
    case "LS":
    case "list_dir":
    case "list_dir_v2":
      return [{ ...common, kind: "search", query: pick(input, "path", "target_directory", "targetDirectory", "directoryPath", "relative_workspace_path") || "." }];
    case "Glob":
    case "Grep":
    case "SemanticSearch":
    case "WebSearch":
    case "glob_file_search":
    case "file_search":
    case "ripgrep_raw_search":
    case "ripgrep_search":
    case "grep_search":
    case "codebase_search":
    case "semantic_search_full":
    case "web_search": {
      const query = pick(input, "pattern", "glob_pattern", "globPattern", "query", "search_term", "searchTerm");
      return [{ ...common, ...(call.hits === undefined ? {} : { hits: call.hits }), kind: "search", query }];
    }
    case "WebFetch":
    case "web_fetch":
      return [{ ...common, kind: "net", method: "GET", host: hostOf(pick(input, "url")) }];
    case "Write":
    case "StrReplace":
    case "edit_file":
    case "edit_file_v2": {
      // A rejected edit changed nothing.
      if (ok === false) return [];
      const asked = name === "Write" ? toLines("+", pick(input, "contents")) : replaceHunk(pick(input, "old_string"), pick(input, "new_string"));
      const { op, hunks } = call.change ?? { op: name === "Write" ? ("create" as const) : ("modify" as const), hunks: asked.length > 0 ? [asked] : [] };
      return [{ ...common, kind: "edit", path: pathOf(input), op, ...countHunks(hunks), hunks }];
    }
    case "Delete":
    case "delete_file":
      return ok === false ? [] : [{ ...common, kind: "edit", path: pathOf(input), op: "delete", added: 0, removed: 0 }];
    case "ApplyPatch":
      if (ok === false) return [];
      return parsePatch(pick(input, "patch", "input")).map((file, index) => ({
        ...common,
        id: `${own.id}.${index + 1}`,
        kind: "edit",
        path: file.path,
        op: file.op,
        ...countHunks(file.hunks),
        hunks: file.hunks,
      }));
    case "TodoWrite":
    case "todo_write": {
      const todos: Json[] = Array.isArray(input.todos) ? input.todos.filter((todo: unknown) => isObject(todo) && typeof todo.content === "string") : [];
      if (todos.length === 0) break;
      const done = todos.filter((todo) => /completed/i.test(String(todo.status))).length;
      return [{ ...common, kind: "plan", tasks: todos.map((todo) => todo.content), done, total: todos.length }];
    }
    case "Task":
    case "task":
    case "task_v2": {
      const about = { kind: "agent" as const, role: pick(input, "description", "subagent_type", "subagentType", "name") || "agent", ...(call.child ? { child: call.child } : {}) };
      const { ms: _ms, ...start } = own;
      const spawned: RawEvent = { ...start, ...about, op: "spawned" };
      return ok === undefined ? [spawned] : [spawned, { ...start, ok, ...about, id: `${own.id}.end`, op: "finished" }];
    }
    case "CallDynamicTool":
    case "CallMcpTool":
    case "call_mcp_tool": {
      const tool = pick(input, "toolName", "tool_name");
      const server = pick(input, "server", "namespace");
      if (!tool || !server) break;
      return [{ ...common, kind: "tool", name: `${server}: ${tool}`, summary: summarize(input.arguments) }];
    }
  }
  return [{ ...common, kind: "tool", name, summary: summarize(input) }];
}
