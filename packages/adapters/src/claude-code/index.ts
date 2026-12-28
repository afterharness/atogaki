import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { readdir, readFile, stat } from "node:fs/promises";
import type { DiffLine } from "@ekonte/schema";
import type { Adapter, RawEvent, SessionRef } from "../adapter.js";
import {
  countHunks,
  countLines,
  findJsonl,
  hasRow,
  hostOf,
  isObject,
  millis,
  parseDiffLines,
  peek,
  readJsonl,
  summarize,
  toLines,
  type Json,
} from "../util.js";

/** Root of Claude Code's saved sessions; honors its own override variable. */
const projects = () =>
  join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");

/**
 * Finds the text a person typed in a `user` row, or null.
 *
 * Most `user` rows are not prompts: they carry tool results, command output,
 * task notifications, and reminders. A slash command keeps what was typed in
 * `<command-args>`, which is the real request when it is not empty.
 */
export function promptText(row: Json): string | null {
  if (row.isMeta || row.isSidechain || row.isCompactSummary || row.promptSource === "system") return null;
  if (isObject(row.origin) && row.origin.kind !== "human") return null;
  const content = row.message?.content;
  const raw: string = Array.isArray(content)
    ? content.flatMap((part: Json) => (part.type === "text" ? [part.text] : [])).join("\n")
    : String(content ?? "");
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw);
  const text = (args ? (args[1] as string) : raw)
    .replace(/<(system-reminder|local-command-\w+)>[\s\S]*?<\/\1>/g, "")
    .replace(/<\/?pasted_content[^>]*>/g, "")
    .trim();
  if (text === "" || /^(<(command|task|bash|local)-|\[Request interrupted|\[Plan written by|Caveat:)/.test(text)) {
    return null;
  }
  return text;
}

/** Text of a tool result, whichever way the row stores it. */
function resultText(block: Json): string {
  if (typeof block.content === "string") return block.content;
  if (!Array.isArray(block.content)) return "";
  return block.content.flatMap((part: Json) => (typeof part.text === "string" ? [part.text] : [])).join("\n");
}

/** Builds hunks from the recorded patch, or from the call's own strings. */
function editHunks(name: string, input: Json, result: Json): DiffLine[][] {
  const patch = Array.isArray(result.structuredPatch) ? result.structuredPatch : [];
  if (patch.length > 0) return patch.map((hunk: Json) => parseDiffLines(hunk.lines ?? []));
  if (name === "Write") return [toLines("+", String(input.content ?? ""))];
  const edits: Json[] = Array.isArray(input.edits) ? input.edits : [input];
  return edits.map((edit) => [
    ...toLines("-", String(edit.old_string ?? "")),
    ...toLines("+", String(edit.new_string ?? edit.new_source ?? "")),
  ]);
}

/** Translates one tool call and its result into events. */
function toolEvents(use: Json, reply: { block: Json; row: Json; t: number | null } | undefined, base: Json): RawEvent[] {
  const input: Json = isObject(use.input) ? use.input : {};
  const result: Json = isObject(reply?.row.toolUseResult) ? reply.row.toolUseResult : {};
  const text = reply ? resultText(reply.block) : "";
  const failed = reply?.block.is_error === true;
  const ms = reply?.t != null && base.t != null ? Math.max(0, reply.t - base.t) : undefined;
  const common = {
    id: String(use.id),
    agent: String(base.agent),
    ...(base.parent ? { parent: String(base.parent) } : {}),
    t: base.t as number | null,
    ...(ms === undefined ? {} : { ms }),
    ...(reply ? { ok: !failed } : {}),
  };
  if (failed && /user (doesn't want|rejected|declined)|permission to use .* (has been )?denied/i.test(text)) {
    return [{ ...common, kind: "gate", op: "denied", what: summarize(input) || use.name }];
  }
  switch (use.name) {
    case "Bash": {
      const exit = /^(?:Error: )?Exit code (\d+)/.exec(text);
      const streams = [result.stdout, result.stderr].filter((part) => typeof part === "string" && part);
      return [
        {
          ...common,
          kind: "shell",
          command: String(input.command ?? ""),
          ...(exit ? { exit: Number(exit[1]) } : reply && !failed ? { exit: 0 } : {}),
          ...(reply ? { output: streams.length > 0 ? streams.join("\n") : text.replace(/^(Error: )?Exit code \d+\n?/, "") } : {}),
          ...(base.cwd ? { cwd: base.cwd } : {}),
        },
      ];
    }
    case "Read": {
      const lines = result.file?.numLines;
      return [
        {
          ...common,
          kind: "read",
          path: String(input.file_path ?? ""),
          ...(typeof lines === "number" ? { lines } : {}),
        },
      ];
    }
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit": {
      if (failed) break;
      const hunks = editHunks(use.name, input, result);
      const created = use.name === "Write" && (result.type === "create" || result.originalFile == null);
      return [
        {
          ...common,
          kind: "edit",
          path: String(input.file_path ?? input.notebook_path ?? ""),
          op: created ? "create" : "modify",
          ...countHunks(hunks),
          hunks,
        },
      ];
    }
    case "Grep":
    case "Glob":
    case "WebSearch": {
      const hits = result.numMatches ?? result.numFiles ?? (use.name === "WebSearch" ? undefined : countLines(text));
      return [
        {
          ...common,
          kind: "search",
          query: String(input.pattern ?? input.query ?? ""),
          ...(typeof hits === "number" ? { hits } : {}),
        },
      ];
    }
    case "WebFetch":
      return [
        {
          ...common,
          kind: "net",
          method: "GET",
          host: hostOf(String(input.url ?? "")),
          ...(typeof result.code === "number" ? { status: result.code } : {}),
        },
      ];
    case "TodoWrite": {
      const todos: Json[] = Array.isArray(input.todos) ? input.todos : [];
      const done = todos.filter((todo) => todo.status === "completed").length;
      return [
        { ...common, kind: "plan", tasks: todos.map((todo) => String(todo.content)), done, total: todos.length },
      ];
    }
    case "Agent":
    case "Task": {
      const role = String(input.description ?? input.subagent_type ?? "agent");
      const child = typeof result.agentId === "string" ? { child: result.agentId } : {};
      const { ok: _ok, ms: _ms, ...start } = common;
      const spawned: RawEvent = { ...start, kind: "agent", op: "spawned", role, ...child };
      if (!reply) return [spawned];
      return [
        spawned,
        { ...common, id: `${common.id}.end`, t: reply.t, kind: "agent", op: "finished", role, ...child },
      ];
    }
    case "ExitPlanMode":
      return [{ ...common, kind: "gate", op: reply && !failed ? "granted" : "asked", what: "Approve the plan" }];
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(String(use.name));
  const name = mcp ? `${mcp[1]}: ${mcp[2]}` : String(use.name);
  return [{ ...common, kind: "tool", name, summary: summarize(input) }];
}

/** Reads one transcript file, for the main agent or a subagent. */
async function readFileEvents(path: string, agent: { id: string; parent?: string }): Promise<RawEvent[]> {
  const rows: Json[] = [];
  for await (const row of readJsonl(path)) rows.push(row);
  const replies = new Map<string, { block: Json; row: Json; t: number | null }>();
  for (const row of rows) {
    if (row.type !== "user" || !Array.isArray(row.message?.content)) continue;
    for (const block of row.message.content) {
      if (block?.type === "tool_result") {
        replies.set(block.tool_use_id, { block, row, t: millis(row.timestamp) });
      }
    }
  }
  const events: RawEvent[] = [];
  let last: number | null = null;
  for (const row of rows) {
    if (row.type === "ai-title" && agent.id === "main") events.push({ kind: "meta", title: row.aiTitle });
    if (row.type !== "user" && row.type !== "assistant") continue;
    const t = millis(row.timestamp);
    const who = { agent: agent.id, ...(agent.parent ? { parent: agent.parent } : {}) };
    if (row.type === "user") {
      const text = agent.id === "main" ? promptText(row) : null;
      if (text !== null) events.push({ id: String(row.uuid), ...who, t, kind: "prompt", text });
    } else {
      const model = row.message?.model;
      if (typeof model === "string" && !model.startsWith("<")) events.push({ kind: "meta", model });
      const blocks: Json[] = Array.isArray(row.message?.content) ? row.message.content : [];
      for (const [index, block] of blocks.entries()) {
        const id = `${row.uuid}.${index}`;
        if (block.type === "text" && block.text?.trim()) {
          events.push({ id, ...who, t, kind: "say", text: block.text.trim() });
        } else if (block.type === "thinking" || block.type === "redacted_thinking") {
          const ms = t !== null && last !== null ? Math.max(0, t - last) : undefined;
          events.push({ id, ...who, t, kind: "think", ...(ms === undefined ? {} : { ms }) });
        } else if (block.type === "tool_use") {
          events.push(...toolEvents(block, replies.get(block.id), { ...who, t, cwd: row.cwd }));
        }
      }
    }
    last = t ?? last;
  }
  return events;
}

/**
 * Claude Code: one JSONL transcript per session under `~/.claude/projects`,
 * with each subagent in its own file in a folder named after the session.
 */
export const claudeCode: Adapter = {
  id: "claude-code",
  name: "Claude Code",
  fidelity: { time: true, output: true, hunks: true, agents: true },

  async list() {
    const files = (await findJsonl(projects())).filter((file) => !file.path.includes("/subagents/"));
    const refs = await Promise.all(files.slice(0, 200).map((file) => this.open(file.path)));
    return refs.filter((ref) => ref !== null);
  },

  async open(path) {
    const { head, tail } = await peek(path);
    const row = head.find((item) => typeof item.sessionId === "string" && typeof item.cwd === "string");
    if (!row) return null;
    // One long row can fill both ends of the file, so only a full read settles it.
    if (![...head, ...tail].some((item) => item.type === "assistant") && !(await hasRow(path, "assistant"))) return null;
    const title = [...head, ...tail].findLast((item) => item.type === "ai-title")?.aiTitle;
    const prompt = head.filter((item) => item.type === "user").map(promptText).find((text) => text !== null);
    const ref: SessionRef = {
      id: basename(path, ".jsonl"),
      harness: "claude-code",
      path,
      cwd: row.cwd,
      updated: (await stat(path)).mtimeMs,
    };
    const label = title ?? prompt?.split("\n")[0]?.slice(0, 80);
    return label ? { ...ref, title: label } : ref;
  },

  async *read(ref) {
    yield* await readFileEvents(ref.path, { id: "main" });
    const folder = join(dirname(ref.path), ref.id, "subagents");
    const files = (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".jsonl"));
    for (const name of files.sort()) {
      const id = basename(name, ".jsonl").replace(/^agent-/, "");
      const meta = await readFile(join(folder, name.replace(/\.jsonl$/, ".meta.json")), "utf8")
        .then((text) => JSON.parse(text) as Json)
        .catch(() => ({}) as Json);
      const events = await readFileEvents(join(folder, name), { id, parent: String(meta.parentAgentId ?? "main") });
      yield* events.filter((event) => event.kind !== "meta");
    }
  },
};
