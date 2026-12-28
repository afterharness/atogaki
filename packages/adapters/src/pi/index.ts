import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { Adapter, RawEvent, SessionRef } from "../adapter.js";
import {
  countHunks,
  findJsonl,
  isObject,
  millis,
  parseUnified,
  peek,
  readJsonl,
  replaceHunk,
  summarize,
  toLines,
  type Json,
} from "../util.js";

const sessions = () => join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "sessions");

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.flatMap((part: Json) => (part?.type === "text" ? [String(part.text)] : [])).join("\n")
      : "";

/**
 * The entries of the branch the user ended on. A session file is a tree, and
 * abandoned attempts stay in it; the last entry is the current position. The
 * first version of the format has no links and is already a straight line.
 */
function activeBranch(entries: Json[]): Json[] {
  if (!entries.some((entry) => typeof entry.id === "string" && "parentId" in entry)) return entries;
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const path: Json[] = [];
  const seen = new Set<Json>();
  for (let entry = entries.at(-1); entry && !seen.has(entry); entry = byId.get(entry.parentId)) {
    seen.add(entry);
    path.push(entry);
  }
  return path.reverse();
}

/** Translates one tool call, joined with its result when there is one. */
function callEvents(call: Json, reply: { message: Json; t: number | null } | undefined, id: string, t: number | null): RawEvent[] {
  const args: Json = isObject(call.arguments) ? call.arguments : {};
  const name = String(call.name);
  const failed = reply?.message.isError === true;
  const common = {
    id,
    agent: "main",
    t,
    ...(reply && reply.t !== null && t !== null ? { ms: Math.max(0, reply.t - t) } : {}),
    ...(reply ? { ok: !failed } : {}),
  };
  const path = String(args.path ?? args.file_path ?? "");
  switch (name) {
    case "read":
      return [{ ...common, kind: "read", path }];
    case "grep":
    case "find":
      return [{ ...common, kind: "search", query: String(args.pattern ?? "") }];
    case "bash": {
      const output = textOf(reply?.message.content);
      const code = /Command exited with code (\d+)\s*$/.exec(output)?.[1];
      const exit = code !== undefined ? { exit: Number(code) } : reply && !failed ? { exit: 0 } : {};
      return [
        {
          ...common,
          ...exit,
          kind: "shell",
          command: String(args.command ?? ""),
          ...(reply ? { output: output.replace(/\s*Command exited with code \d+\s*$/, "") } : {}),
        },
      ];
    }
    case "write":
    case "edit": {
      // A rejected edit changed nothing.
      if (failed) return [];
      const patch = reply?.message.details?.patch;
      const edits: Json[] = Array.isArray(args.edits) ? args.edits : [args];
      const hunks =
        name === "write"
          ? [toLines("+", String(args.content ?? ""))]
          : typeof patch === "string"
            ? parseUnified(patch)
            : edits.map((edit) => replaceHunk(String(edit.oldText ?? ""), String(edit.newText ?? "")));
      return [{ ...common, kind: "edit", path, op: name === "write" ? "create" : "modify", ...countHunks(hunks), hunks }];
    }
    default:
      return [{ ...common, kind: "tool", name, summary: summarize(args) }];
  }
}

/**
 * Pi: one JSONL file per session under `~/.pi/agent/sessions`, whose entries
 * form a tree. Written from Pi's published format description.
 */
export const pi: Adapter = {
  id: "pi",
  name: "Pi",
  fidelity: { time: true, output: true, hunks: true, agents: false },

  async list() {
    const files = await findJsonl(sessions());
    const refs = await Promise.all(files.slice(0, 200).map((file) => this.open(file.path)));
    return refs.filter((ref) => ref !== null);
  },

  async open(path) {
    const { head, tail } = await peek(path);
    const header = head[0];
    if (header?.type !== "session" || typeof header.id !== "string") return null;
    const named = [...head, ...tail].findLast((row) => row.type === "session_info" && row.name)?.name;
    const prompt = head.find((row) => row.type === "message" && row.message?.role === "user");
    const title = named ?? textOf(prompt?.message.content).trim().split("\n")[0]?.slice(0, 80);
    const ref: SessionRef = {
      id: header.id || basename(path, ".jsonl"),
      harness: "pi",
      path,
      ...(typeof header.cwd === "string" ? { cwd: header.cwd } : {}),
      ...(title ? { title: String(title) } : {}),
      updated: (await stat(path)).mtimeMs,
    };
    return ref;
  },

  async *read(ref) {
    const rows: Json[] = [];
    for await (const row of readJsonl(ref.path)) if (row.type !== "session") rows.push(row);
    const branch = activeBranch(rows);
    const time = (row: Json) => millis(row.timestamp) ?? millis(row.message?.timestamp);
    const replies = new Map<string, { message: Json; t: number | null }>();
    for (const row of branch) {
      if (row.message?.role === "toolResult") replies.set(row.message.toolCallId, { message: row.message, t: time(row) });
    }
    for (const [index, row] of branch.entries()) {
      if (row.type !== "message" || !isObject(row.message)) continue;
      const { role, content, model } = row.message;
      const base = String(row.id ?? `r${index + 1}`);
      const t = time(row);
      if (role === "user" && textOf(content).trim() !== "") {
        yield { id: base, agent: "main", t, kind: "prompt", text: textOf(content).trim() };
      }
      if (role !== "assistant") continue;
      if (model) yield { kind: "meta", model: String(model) };
      for (const [at, part] of (Array.isArray(content) ? content : []).entries()) {
        const id = `${base}.${at + 1}`;
        if (part.type === "text" && String(part.text).trim() !== "") yield { id, agent: "main", t, kind: "say", text: String(part.text) };
        else if (part.type === "thinking") yield { id, agent: "main", t, kind: "think" };
        else if (part.type === "toolCall") yield* callEvents(part, replies.get(part.id), id, t);
      }
    }
  },
};
