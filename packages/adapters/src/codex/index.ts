import { homedir } from "node:os";
import { basename, join } from "node:path";
import { stat } from "node:fs/promises";
import type { Adapter, RawEvent, SessionRef } from "../adapter.js";
import {
  countHunks,
  findJsonl,
  isObject,
  millis,
  parsePatch,
  parseUnified,
  peek,
  readJsonl,
  summarize,
  toLines,
  type Json,
} from "../util.js";

const sessions = () => join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");

/** The harness records its own context as user messages; those are not prompts. */
const isInjected = (text: string) => /^\s*(<|# AGENTS\.md|\[Request interrupted)/.test(text);

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.flatMap((part: Json) => (typeof part?.text === "string" ? [part.text] : [])).join("\n")
      : "";

/** Unwraps `["bash", "-lc", "real command"]` to the real command. */
function commandText(command: unknown): string {
  if (typeof command === "string") return command;
  if (!Array.isArray(command)) return "";
  const parts = command.map(String);
  return /(^|\/)(ba|z|da)?sh$/.test(parts[0] ?? "") && /^-\w*c$/.test(parts[1] ?? "")
    ? parts.slice(2).join(" ")
    : parts.join(" ");
}

type Common = Pick<RawEvent & { id: string }, "id"> & { agent: string; t: number | null; ms?: number; ok?: boolean };

function patchEvents(patch: string, common: Common): RawEvent[] {
  return parsePatch(patch).map((file, index) => ({
    ...common,
    id: `${common.id}.${index + 1}`,
    kind: "edit",
    path: file.path,
    op: file.op,
    ...countHunks(file.hunks),
    hunks: file.hunks,
  }));
}

/** Translates an item from the current format, where each row is complete. */
function itemEvents(item: Json, payload: Json, row: Json): RawEvent[] {
  const end = millis(payload.completed_at_ms) ?? millis(row.timestamp);
  const start = millis(payload.started_at_ms) ?? end;
  const common: Common = {
    id: String(item.id),
    agent: "main",
    t: start,
    ...(start !== null && end !== null ? { ms: end - start } : {}),
  };
  const ok = item.status === undefined ? {} : { ok: item.status === "completed" };
  switch (item.type) {
    case "UserMessage": {
      const text = textOf(item.content).trim();
      return text === "" || isInjected(text) ? [] : [{ ...common, kind: "prompt", text }];
    }
    case "AgentMessage": {
      const text = textOf(item.content).trim();
      return text === "" ? [] : [{ ...common, kind: "say", text }];
    }
    case "Reasoning":
      return [{ ...common, kind: "think" }];
    case "CommandExecution": {
      const exit = typeof item.exit_code === "number" ? { exit: item.exit_code, ok: item.exit_code === 0 } : ok;
      return [
        {
          ...common,
          ...exit,
          kind: "shell",
          command: commandText(item.command),
          output: String(item.aggregated_output ?? ""),
          ...(typeof item.cwd === "string" ? { cwd: item.cwd } : {}),
        },
      ];
    }
    case "FileChange":
      return Object.entries(isObject(item.changes) ? item.changes : {}).map(([path, change], index) => {
        const lines = String(change.content ?? "");
        const op = change.type === "add" ? "create" : change.type === "delete" ? "delete" : change.move_path ? "rename" : "modify";
        const hunks = change.unified_diff
          ? parseUnified(change.unified_diff)
          : [toLines(op === "delete" ? "-" : "+", lines)];
        return { ...common, ...ok, id: `${common.id}.${index + 1}`, kind: "edit", path, op, ...countHunks(hunks), hunks };
      });
    case "Extension":
      if (typeof item.query === "string") return [{ ...common, kind: "search", query: item.query }];
      break;
    case "McpToolCall":
      return [
        {
          ...common,
          ok: item.status === "completed" && item.result?.isError !== true,
          kind: "tool",
          name: `${item.server}: ${item.tool}`,
          summary: summarize(item.arguments),
        },
      ];
  }
  const { type, id: _id, status: _status, ...rest } = item;
  return [{ ...common, ...ok, kind: "tool", name: String(item.kind ?? type), summary: summarize(rest) }];
}

/** Reads the exit code and text out of a tool result, in either old shape. */
function parseOutput(output: unknown): { output: string; exit?: number; ms?: number } {
  const text = typeof output === "string" ? output : textOf(output);
  try {
    const parsed: unknown = JSON.parse(text);
    if (isObject(parsed) && "output" in parsed) {
      const { exit_code: exit, duration_seconds: seconds } = parsed.metadata ?? {};
      return {
        output: String(parsed.output),
        ...(typeof exit === "number" ? { exit } : {}),
        ...(typeof seconds === "number" ? { ms: Math.round(seconds * 1000) } : {}),
      };
    }
  } catch {
    // Plain text output.
  }
  const exit = /^(?:Process exited with code|Exit code:) (\d+)/m.exec(text);
  return { output: text.replace(/^[\s\S]*?^Output:\n/m, ""), ...(exit ? { exit: Number(exit[1]) } : {}) };
}

/** Translates a call from the older format, joined with its output row. */
function callEvents(payload: Json, reply: Json | undefined, common: Common): RawEvent[] {
  const name = String(payload.name);
  let args: Json = {};
  try {
    const parsed: unknown = JSON.parse(payload.arguments ?? "{}");
    if (isObject(parsed)) args = parsed;
  } catch {
    args = {};
  }
  const result = reply ? parseOutput(reply.output) : undefined;
  const settled: Common = {
    ...common,
    ...(result?.ms === undefined ? {} : { ms: result.ms }),
    ...(result?.exit === undefined ? {} : { ok: result.exit === 0 }),
  };
  if (name === "apply_patch") return patchEvents(String(payload.input ?? args.input ?? args.patch ?? ""), settled);
  if (["shell", "exec_command", "shell_command", "local_shell", "container.exec"].includes(name)) {
    const command = args.command ?? args.cmd;
    const patch = /\*\*\* Begin Patch[\s\S]*\*\*\* End Patch/.exec(Array.isArray(command) ? command.join("\n") : String(command));
    if (patch) return settled.ok === false ? [] : patchEvents(patch[0], settled);
    const cwd = args.workdir ?? args.cwd;
    return [
      {
        ...settled,
        kind: "shell",
        command: commandText(command),
        ...(result?.exit === undefined ? {} : { exit: result.exit }),
        ...(result ? { output: result.output } : {}),
        ...(typeof cwd === "string" ? { cwd } : {}),
      },
    ];
  }
  if (name === "update_plan") {
    const steps: Json[] = Array.isArray(args.plan) ? args.plan : [];
    return [
      {
        ...common,
        kind: "plan",
        tasks: steps.map((step) => String(step.step)),
        done: steps.filter((step) => step.status === "completed").length,
        total: steps.length,
      },
    ];
  }
  return [{ ...settled, kind: "tool", name, summary: summarize(payload.input ?? args) }];
}

/**
 * Codex CLI: one JSONL "rollout" per session under `~/.codex/sessions`.
 *
 * Two formats are in the wild. Newer files record finished `item_completed`
 * rows next to the raw model calls that caused them, so when any are present
 * they are the only source; reading both would count each action twice. Older
 * files need each `function_call` joined to its output.
 */
export const codex: Adapter = {
  id: "codex",
  name: "Codex",
  fidelity: { time: true, output: true, hunks: true, agents: false },

  async list() {
    const files = await findJsonl(sessions());
    const refs = await Promise.all(files.slice(0, 200).map((file) => this.open(file.path)));
    return refs.filter((ref) => ref !== null);
  },

  async open(path) {
    const { head } = await peek(path, 262144);
    const meta = head.find((row) => row.type === "session_meta")?.payload;
    if (!isObject(meta)) return null;
    const prompts = head.flatMap(({ payload }) => {
      if (payload?.type === "user_message") return [String(payload.message ?? "")];
      return payload?.item?.type === "UserMessage" ? [textOf(payload.item.content)] : [];
    });
    const title = prompts.find((text) => text.trim() !== "" && !isInjected(text))?.trim().split("\n")[0]?.slice(0, 80);
    const ref: SessionRef = {
      id: String(meta.id ?? basename(path, ".jsonl")),
      harness: "codex",
      path,
      ...(typeof meta.cwd === "string" ? { cwd: meta.cwd } : {}),
      ...(title ? { title } : {}),
      updated: (await stat(path)).mtimeMs,
    };
    return ref;
  },

  async *read(ref) {
    const rows: Json[] = [];
    for await (const row of readJsonl(ref.path)) rows.push(row);
    const itemized = rows.some((row) => row.payload?.type === "item_completed");
    const replies = new Map<string, Json>();
    for (const { payload } of rows) {
      if (/_call_output$/.test(payload?.type ?? "")) replies.set(payload.call_id, payload);
    }
    let last: number | null = null;
    for (const [index, row] of rows.entries()) {
      const payload: Json = isObject(row.payload) ? row.payload : {};
      const t = millis(row.timestamp);
      const common: Common = { id: String(payload.call_id ?? `r${index}`), agent: "main", t };
      if (row.type === "turn_context" && payload.model) yield { kind: "meta", model: payload.model };
      if (itemized) {
        if (payload.type === "item_completed" && isObject(payload.item)) yield* itemEvents(payload.item, payload, row);
        continue;
      }
      if (payload.type === "user_message" && !isInjected(payload.message ?? "")) {
        yield { ...common, kind: "prompt", text: String(payload.message).trim() };
      } else if (payload.type === "agent_message") {
        yield { ...common, kind: "say", text: String(payload.message) };
      } else if (payload.type === "reasoning") {
        yield { ...common, kind: "think", ...(t !== null && last !== null ? { ms: t - last } : {}) };
      } else if (payload.type === "function_call" || payload.type === "custom_tool_call" || payload.type === "local_shell_call") {
        yield* callEvents(payload, replies.get(payload.call_id), common);
      } else if (payload.type === "web_search_call") {
        yield { ...common, kind: "search", query: String(payload.action?.query ?? "") };
      }
      last = t ?? last;
    }
  },
};
