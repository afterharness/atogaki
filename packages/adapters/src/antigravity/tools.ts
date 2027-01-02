import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DiffLine } from "@atogaki/schema";
import type { RawEvent } from "../adapter.js";
import { countHunks, hostOf, isObject, pick, replaceHunk, summarize, toLines, type Json } from "../util.js";

/** One tool call, from either of Antigravity's stores, before translation. */
export interface Call {
  name: string;
  input: Json;
  /** Whether it worked; missing when it never ended, or the store does not say. */
  ok?: boolean;
  /** The person, or a rule of theirs, did not let it run. */
  denied?: boolean;
  /** The result, as the model was given it. */
  result?: string;
  /** Output of a command on its own, where the store has that. */
  output?: string;
  exit?: number;
  /** What an edit did to the file, where the store has that. */
  change?: { created: boolean; hunks: DiffLine[][] };
}

/** What all events of one call share. */
export interface Common {
  id: string;
  agent: string;
  parent?: string;
  t: number | null;
  ms?: number;
}

/** A command that took too long to wait for, and the task that it became. */
const BACKGROUND = /^Tool is running as a background task with task id: \S*?task-(\d+)/m;

/** The number of the task that a result says a command became, which is that of the step it was started in. */
export const taskOf = (result: string): number | undefined => {
  const task = BACKGROUND.exec(result)?.[1];
  return task === undefined ? undefined : Number(task);
};

/** What a message from the system says came of a command in the background. */
export function finishedTask(message: string): { task: number; result: string } | undefined {
  const [, task, result] = /Task id "[^"]*?task-(\d+)" finished with result:([\s\S]*)/.exec(message) ?? [];
  return task === undefined ? undefined : { task: Number(task), result: (result ?? "").replace(/<\/SYSTEM_MESSAGE>\s*$/, "").trim() };
}

/** Lines that Antigravity puts before the output of a command, which the command did not write. */
const AROUND = /^(Created At: .*|Completed At: .*|Duration: .*|Command exited with code -?\d+\.|\s*The command (completed successfully|failed with exit code: -?\d+)\.?|\s*(Output|Stdout|Stderr):\s*)$/;

/** What a command wrote, without what Antigravity tells the model about it. Older versions do not mark where it starts. */
function cleanOutput(result: string): string {
  const [head = "", ...output] = result.split(/^Command output:\n/m);
  const text = output.length > 0 ? output.join("Command output:\n") : head.split("\n").filter((line) => !AROUND.test(line)).join("\n");
  return text.replace(/\n\s*Log: file:\S+\s*$/, "").trim();
}

/** More than this is not worth reading for the few lines that a video shows. */
const MAX_OUTPUT = 5_000_000;

/**
 * A result in full. Antigravity cuts the middle out of a long one, where the
 * test that failed can be, and keeps all of it in a file of its own.
 *
 * The result names that file, but only the place where it should be is looked
 * at: a session can come from someone else, and could name any file.
 */
export function wholeResult(folder: string, step: number, result: string): string {
  if (!/<truncated \d+ /.test(result)) return result;
  const path = join(folder, ".system_generated", "steps", String(step), "output.txt");
  try {
    return statSync(path).size > MAX_OUTPUT ? result : readFileSync(path, "utf8");
  } catch {
    return result;
  }
}

/** The exit code that the text of a result names; undefined when it does not tell. */
function exitIn(result: string): number | undefined {
  const code = /(?:exit|exited with) code:? (-?\d+)/.exec(result)?.[1];
  return code !== undefined ? Number(code) : /^\s*The command completed successfully/m.test(result) ? 0 : undefined;
}

/** What an edit was asked to do. One call can ask for several, and the names of its arguments have changed. */
function askedHunks(input: Json): DiffLine[][] {
  const list = [input.Edits, input.ReplacementChunks].find(Array.isArray) ?? [input];
  return list
    .filter(isObject)
    .map((edit) => replaceHunk(pick(edit, "Target", "TargetContent"), pick(edit, "Replacement", "ReplacementContent")))
    .filter((hunk) => hunk.length > 0);
}

/**
 * Translates one tool call. Tools for files have two names: the apps and
 * older versions of the CLI use the second.
 */
export function callEvents(call: Call, own: Common): RawEvent[] {
  const { name, input, ok, result = "" } = call;
  const common = { ...own, ...(ok === undefined ? {} : { ok }) };
  const path = pick(input, "Path", "TargetFile", "AbsolutePath", "target_file", "File");
  if (call.denied) return [{ ...own, ok: false, kind: "gate", op: "denied", what: pick(input, "CommandLine", "Url", "query") || path || summarize(input) || name }];
  switch (name) {
    case "run_command": {
      const background = taskOf(result) !== undefined;
      const exit = call.exit ?? (background ? undefined : exitIn(result));
      const cwd = pick(input, "Cwd");
      const output = background ? undefined : call.output || cleanOutput(result);
      const { ok: _ok, ...rest } = common;
      return [
        {
          ...rest,
          ...(exit !== undefined ? { exit, ok: exit === 0 && ok !== false } : ok === undefined || background ? {} : { ok }),
          ...(cwd ? { cwd } : {}),
          kind: "shell",
          command: pick(input, "CommandLine"),
          ...(output === undefined ? {} : { output }),
        },
      ];
    }
    case "read_file":
    case "view_file":
    case "view_file_outline":
    case "view_code_item":
      return [{ ...common, kind: "read", path }];
    case "list_dir":
      return [{ ...common, kind: "search", query: pick(input, "DirectoryPath", "Path") || "." }];
    case "grep_search":
    case "find_by_name":
    case "search_web": {
      const hits = /^Found (\d+) results?$/m.exec(result)?.[1];
      return [{ ...common, ...(hits === undefined ? {} : { hits: Number(hits) }), kind: "search", query: pick(input, "Query", "Pattern", "query") }];
    }
    case "read_url_content":
      return [{ ...common, kind: "net", method: "GET", host: hostOf(pick(input, "Url")) }];
    case "write_file":
    case "write_to_file":
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content":
    case "sed_file": {
      // An edit that failed changed nothing.
      if (ok === false) return [];
      const writes = name.startsWith("write");
      const written = toLines("+", pick(input, "Content", "CodeContent"));
      const { created, hunks } = call.change ?? { created: writes && ![input.Append, input.Overwrite].some((flag) => String(flag) === "true"), hunks: !writes ? askedHunks(input) : written.length > 0 ? [written] : [] };
      return [{ ...common, kind: "edit", path, op: created ? "create" : "modify", ...countHunks(hunks), hunks }];
    }
    case "update_steps": {
      const steps: Json[] = Array.isArray(input.steps) ? input.steps.filter((step: unknown) => isObject(step) && typeof step.title === "string") : [];
      if (steps.length === 0) break;
      return [{ ...common, kind: "plan", tasks: steps.map((step) => step.title), done: steps.filter((step) => step.status === "done").length, total: steps.length }];
    }
    case "call_mcp_tool": {
      const [server, tool] = [pick(input, "ServerName"), pick(input, "ToolName")];
      if (!server || !tool) break;
      return [{ ...common, kind: "tool", name: `${server}: ${tool}`, summary: summarize(input.Arguments) }];
    }
  }
  // What Antigravity writes about a call for people comes first, as it says more than the arguments.
  return [{ ...common, kind: "tool", name, summary: pick(input, "toolSummary") || summarize(input) }];
}

/** The subagents that a call starts, by what they are there for. */
export function rolesIn(input: Json): string[] {
  const list: unknown[] = Array.isArray(input.Subagents) ? input.Subagents : [input];
  return list.map((entry) => (isObject(entry) && pick(entry, "Role", "TypeName")) || "agent");
}

/**
 * What a person typed, or an empty string. Some versions wrap it, and add what
 * the model should know besides. A command on its own, such as `/compact`, is
 * not part of the conversation.
 */
export function promptText(saved: string): string {
  const text = (/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(saved)?.[1] ?? saved).trim();
  return /^\/[\w-]+$/.test(text) ? "" : text;
}
