import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Adapter, RawEvent, SessionRef } from "../adapter.js";
import {
  countHunks,
  hostOf,
  isObject,
  millis,
  parsePatch,
  parseUnified,
  peek,
  readJsonl,
  replaceHunk,
  summarize,
  toLines,
  type Json,
} from "../util.js";

/** Root of Copilot CLI's saved sessions; honors its own override variable. */
const sessions = () => join(process.env.COPILOT_HOME || join(homedir(), ".copilot"), "session-state");

/** A row's payload. Every row has one, next to its type, id, and time. */
const dataOf = (row: Json): Json => (isObject(row.data) ? row.data : {});

/**
 * What a person typed, or an empty string. Copilot saves what skills, other
 * agents, and its autopilot say to the model as user messages too.
 */
function promptText(row: Json): string {
  const { content, source, isAutopilotContinuation, agentAuthored } = dataOf(row);
  if (row.type !== "user.message" || row.agentId || isAutopilotContinuation || agentAuthored) return "";
  if (typeof source === "string" && source !== "" && source !== "user") return "";
  return String(content ?? "").trim();
}

/** A field of `workspace.yaml`, which is flat and next to the events. */
async function workspaceField(path: string, field: string): Promise<string | undefined> {
  const text = await readFile(join(dirname(path), "workspace.yaml"), "utf8").catch(() => "");
  const value = new RegExp(`^${field}: *(.+)$`, "m").exec(text)?.[1]?.trim();
  return value?.replace(/^(["'])(.*)\1$/, "$2") || undefined;
}

/** What is known about a call besides its start: how it ended, and the subagent it ran. */
interface Outcome {
  done?: { data: Json; t: number | null };
  child?: string;
  childEnd?: { ok: boolean; t: number | null };
}

/** Takes the line with the exit code off the end of a command's output. */
function shellResult(data: Json): { output: string; exit?: number } {
  const text = String(data.result?.detailedContent ?? data.result?.content ?? data.error?.message ?? "");
  const marker = /\n?<(?:shellId: \S+ completed|exited) with exit code (-?\d+)>\s*$/.exec(text);
  const exit = data.shellExecution?.exitCode ?? (marker ? Number(marker[1]) : undefined);
  return { output: marker ? text.slice(0, marker.index) : text, ...(typeof exit === "number" ? { exit } : {}) };
}

/** Translates one tool call, joined with its outcome when there is one. */
function callEvents(call: Json, { done, child, childEnd }: Outcome, own: { id: string; agent: string; parent?: string; t: number | null }): RawEvent[] {
  const args: Json = isObject(call.arguments) ? call.arguments : {};
  const name = String(call.toolName);
  const failed = done?.data.success === false;
  const common = {
    ...own,
    ...(done && done.t !== null && own.t !== null ? { ms: Math.max(0, done.t - own.t) } : {}),
    ...(done ? { ok: !failed } : {}),
  };
  if (failed && /^(denied|rejected)$/.test(String(done?.data.error?.code))) {
    // A patch is a text of its own, and the files in it say more than the name of the tool.
    const files = typeof call.arguments === "string" ? parsePatch(call.arguments).map((file) => file.path).join(", ") : "";
    return [{ ...common, kind: "gate", op: "denied", what: String(args.command ?? "") || files || summarize(args) || name }];
  }
  const path = String(args.path ?? "");
  // The diff that is shown to the person is of the file itself, so it beats the arguments.
  const shown = parseUnified(String(done?.data.result?.detailedContent ?? "")).filter((hunk) => hunk.length > 0);
  switch (name) {
    case "view":
      if (done?.data.toolTelemetry?.properties?.viewType === "directory") return [{ ...common, kind: "search", query: path }];
      return [{ ...common, kind: "read", path }];
    case "grep":
    case "rg":
    case "glob":
      return [{ ...common, kind: "search", query: String(args.pattern ?? "") }];
    case "web_search":
      return [{ ...common, kind: "search", query: String(args.query ?? "") }];
    case "web_fetch":
      return [{ ...common, kind: "net", method: "GET", host: hostOf(String(args.url ?? "")) }];
    case "bash":
    case "powershell": {
      const { ok: _ok, ...rest } = common;
      const { output, exit } = done ? shellResult(done.data) : { output: undefined, exit: undefined };
      const ok = exit === undefined ? common.ok : exit === 0 && !failed;
      return [
        {
          ...rest,
          ...(ok === undefined ? {} : { ok }),
          ...(exit === undefined ? {} : { exit }),
          kind: "shell",
          command: String(args.command ?? ""),
          ...(output === undefined ? {} : { output }),
        },
      ];
    }
    case "create":
    case "edit": {
      // A rejected edit changed nothing.
      if (failed) return [];
      const asked = name === "create" ? toLines("+", String(args.file_text ?? "")) : replaceHunk(String(args.old_str ?? ""), String(args.new_str ?? ""));
      const hunks = shown.length > 0 ? shown : [asked];
      return [{ ...common, kind: "edit", path, op: name === "create" ? "create" : "modify", ...countHunks(hunks), hunks }];
    }
    case "apply_patch": {
      if (failed) return [];
      const patch = typeof call.arguments === "string" ? call.arguments : String(args.input ?? args.patch ?? "");
      return parsePatch(patch).map((file, index) => ({
        ...common,
        id: `${own.id}.${index + 1}`,
        kind: "edit",
        path: file.path,
        op: file.op,
        ...countHunks(file.hunks),
        hunks: file.hunks,
      }));
    }
    case "task": {
      const about = { kind: "agent" as const, role: String(args.description ?? args.name ?? args.agent_type ?? "agent"), ...(child ? { child } : {}) };
      const spawned: RawEvent = { ...own, ...about, op: "spawned" };
      // One in the background goes on after its call has returned, so its own end counts.
      const end = childEnd ?? (done && args.mode !== "background" ? { ok: !failed, t: done.t } : undefined);
      if (!end) return [spawned];
      return [spawned, { ...own, ...about, id: `${own.id}.end`, t: end.t ?? own.t, ok: end.ok, op: "finished" }];
    }
  }
  const label = call.mcpServerName ? `${call.mcpServerName}: ${call.mcpToolName ?? name}` : name;
  return [{ ...common, kind: "tool", name: label, summary: summarize(call.arguments) }];
}

/**
 * GitHub Copilot CLI: a folder per session under `~/.copilot/session-state`,
 * with everything that happened in `events.jsonl`. Versions before 1.0 kept a
 * single file per session. Subagents write to the file of the session, under
 * an id of their own.
 *
 * Written from the event types that GitHub publishes with the Copilot SDK, and
 * checked against sessions of versions 1.0.65 to 1.0.129.
 */
export const copilot: Adapter = {
  id: "copilot",
  name: "Copilot CLI",
  fidelity: { time: true, output: true, hunks: true, agents: true },

  async list() {
    const entries = await readdir(sessions(), { withFileTypes: true }).catch(() => []);
    const paths = entries.flatMap((entry) => {
      if (entry.isDirectory()) return [join(sessions(), entry.name, "events.jsonl")];
      return entry.name.endsWith(".jsonl") ? [join(sessions(), entry.name)] : [];
    });
    const files = await Promise.all(paths.map(async (path) => ({ path, updated: (await stat(path).catch(() => null))?.mtimeMs })));
    const newest = files.filter((file) => file.updated !== undefined).sort((a, b) => Number(b.updated) - Number(a.updated));
    const refs = await Promise.all(newest.slice(0, 200).map((file) => this.open(file.path)));
    return refs.filter((ref) => ref !== null);
  },

  async open(path) {
    const { head } = await peek(path);
    const start = head.find((row) => row.type === "session.start");
    if (!start || typeof dataOf(start).sessionId !== "string") return null;
    const own = basename(path) === "events.jsonl";
    const cwd = dataOf(start).context?.cwd ?? (own ? await workspaceField(path, "cwd") : undefined);
    const prompt = head.map(promptText).find((text) => text !== "");
    const title = (own ? await workspaceField(path, "name") : undefined) ?? prompt?.split("\n")[0]?.slice(0, 80);
    const ref: SessionRef = {
      id: dataOf(start).sessionId,
      harness: "copilot",
      path,
      ...(typeof cwd === "string" && cwd !== "" ? { cwd } : {}),
      ...(title ? { title } : {}),
      updated: (await stat(path)).mtimeMs,
    };
    return ref;
  },

  async *read(ref) {
    const rows: Json[] = [];
    for await (const row of readJsonl(ref.path)) rows.push(row);
    const outcomes = new Map<string, Outcome>();
    const parents = new Map<string, string>();
    const outcome = (id: unknown): Outcome => {
      const known = outcomes.get(String(id)) ?? {};
      outcomes.set(String(id), known);
      return known;
    };
    for (const row of rows) {
      const data = dataOf(row);
      const t = millis(row.timestamp);
      if (row.type === "tool.execution_start" && row.agentId) parents.set(String(data.toolCallId), String(row.agentId));
      if (row.type === "tool.execution_complete") outcome(data.toolCallId).done = { data, t };
      if (row.type === "subagent.started") outcome(data.toolCallId).child = String(row.agentId ?? data.toolCallId);
      if (row.type === "subagent.completed" || row.type === "subagent.failed") {
        outcome(data.toolCallId).childEnd = { ok: row.type === "subagent.completed" && data.cancelled !== true, t };
      }
    }
    /** The agent that made the call a subagent was started by, for each one that is not the main agent. */
    const startedBy = new Map([...outcomes].flatMap(([call, { child }]) => (child ? [[child, parents.get(call) ?? "main"] as const] : [])));

    for (const [index, row] of rows.entries()) {
      const data = dataOf(row);
      const t = millis(row.timestamp);
      const id = String(row.id ?? `r${index + 1}`);
      const agent = row.agentId ? String(row.agentId) : "main";
      const who = { agent, ...(agent === "main" ? {} : { parent: startedBy.get(agent) ?? "main" }) };
      if (row.type === "session.start" || row.type === "session.model_change") {
        const model = data.newModel ?? data.selectedModel;
        // "auto" leaves the choice to Copilot, and each message then names its own.
        if (model && model !== "auto") yield { kind: "meta", model: String(model) };
      } else if (row.type === "user.message") {
        const text = promptText(row);
        if (text !== "") yield { id, ...who, t, kind: "prompt", text };
      } else if (row.type === "assistant.message") {
        if (data.model) yield { kind: "meta", model: String(data.model), agent };
        if (data.reasoningText || data.reasoningOpaque || data.reasoningBlocks) yield { id: `${id}.t`, ...who, t, kind: "think" };
        const text = String(data.content ?? "").trim();
        if (text !== "") yield { id, ...who, t, kind: "say", text };
      } else if (row.type === "tool.execution_start") {
        yield* callEvents(data, outcome(data.toolCallId), { id, ...who, t });
      }
    }
  },
};
