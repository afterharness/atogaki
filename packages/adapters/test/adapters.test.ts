import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { formatSession, HARNESSES, parseSession, type SessionEvent } from "@atogaki/schema";
import { capture, claudeCode, codex, copilot, cursor, gemini, grok, opencode, pi, type Adapter } from "../src/index.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

/** Captures a fixture the way the CLI captures a real session. */
async function load(adapter: Adapter, name: string) {
  const ref = await adapter.open(fixture(name));
  if (!ref) throw new Error(`${name} was not recognized`);
  return capture(adapter, ref);
}

/** Condenses an event to one line, so snapshots read as a script. */
function line(event: SessionEvent): string {
  const { id: _id, t, ms, kind, agent, parent: _parent, ...rest } = event;
  return `${t} ${ms ?? "-"} ${agent} ${kind} ${JSON.stringify(rest)}`;
}

const cases: [string, Adapter, string][] = [
  ["claude-code", claudeCode, "claude-code/fixture-claude.jsonl"],
  ["codex 2025", codex, "codex/rollout-2025.jsonl"],
  ["codex 2026", codex, "codex/rollout-2026.jsonl"],
  ["opencode export", opencode, "opencode/export-v1.json"],
  ["pi", pi, "pi/session.jsonl"],
  ["gemini", gemini, "gemini/tmp/app/chats/session-2026-01-05T10-00-fixture0.jsonl"],
  ["gemini 2025", gemini, "gemini/tmp/app/chats/session-2025-09-05T10-00-fixture1.json"],
  ["copilot", copilot, "copilot/session-state/copilot-fixture/events.jsonl"],
  ["grok", grok, "grok/sessions/app-0123/grok-fixture/updates.jsonl"],
  ["cursor transcript", cursor, "cursor/projects/Users-sam-code-app/agent-transcripts/11111111-2222-4333-8444-555555555555/11111111-2222-4333-8444-555555555555.jsonl"],
];

describe.each(cases)("%s", (_name, adapter, file) => {
  test("translates the recorded session", async () => {
    const session = await load(adapter, file);
    expect(session.header).toMatchSnapshot("header");
    expect(session.events.map(line)).toMatchSnapshot("events");
  });

  test("produces valid events with unique ids and no reasoning text", async () => {
    const session = await load(adapter, file);
    const text = formatSession(session);
    expect(parseSession(text)).toEqual(session);
    expect(text).not.toContain("PRIVATE REASONING");
    expect(text).not.toMatch(/\/(Users|home)\/sam/);
    expect(new Set(session.events.map((event) => event.id)).size).toBe(session.events.length);
  });

  test("starts the clock at zero and keeps events in order", async () => {
    const times = (await load(adapter, file)).events.map((event) => event.t ?? 0);
    expect(times[0]).toBe(0);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});

test("every harness is credited by its adapter's name", () => {
  expect(HARNESSES).toEqual(Object.fromEntries([claudeCode, codex, opencode, pi, gemini, copilot, cursor, grok].map(({ id, name }) => [id, name])));
});

test("adapters reject each other's files", async () => {
  for (const [, adapter] of cases) {
    for (const [, owner, file] of cases) {
      if (adapter !== owner) expect(await adapter.open(fixture(file))).toBeNull();
    }
  }
});

test("a Claude Code session is found even when long rows fill both ends of its file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atogaki-"));
  const row = (type: string, text: string) =>
    JSON.stringify({ type, sessionId: "s", cwd: "/work/app", message: { role: type, content: text } });
  const long = "x".repeat(80_000);
  const start = JSON.stringify({ type: "mode", sessionId: "s", cwd: "/work/app" });
  const write = async (name: string, rows: string[]) => {
    await writeFile(join(dir, name), rows.join("\n") + "\n");
    return claudeCode.open(join(dir, name));
  };
  expect(await write("a.jsonl", [start, row("user", long), row("assistant", "ok"), row("user", long)])).not.toBeNull();
  expect(await write("b.jsonl", [start, row("user", long), row("user", long)])).toBeNull();
  await rm(dir, { recursive: true });
});

describe("OpenCode's database", () => {
  const time = 1767607200000;
  let home: string;

  /** Builds a database with the columns of version 2 that the adapter reads. */
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "atogaki-"));
    await mkdir(join(home, "opencode"));
    const db = new DatabaseSync(join(home, "opencode", "opencode.db"));
    db.exec(`
      create table session_v2 (id text, parent_id text, directory text, title text, agent text, time_created integer, time_updated integer);
      create table session_message (id text, session_id text, type text, seq integer, time_created integer, data text);
      create table session_part (message_id text, session_id text, ordinal integer, type text, call_id text, time_created integer, data text);
    `);
    const session = db.prepare("insert into session_v2 values (?, ?, '/work/app', ?, 'build', ?, ?)");
    session.run("ses_1", null, "Add a cache", time, time + 20_000);
    session.run("ses_2", "ses_1", "Check the docs", time + 5_000, time + 8_000);
    session.run("ses_empty", null, "Nothing here", time, time + 90_000);
    const message = db.prepare("insert into session_message values (?, ?, ?, ?, ?, ?)");
    message.run("m1", "ses_1", "user", 1, time, JSON.stringify({ text: "Add a cache" }));
    message.run("m2", "ses_1", "assistant", 2, time + 1_000, JSON.stringify({ model: { id: "test-model-1" } }));
    message.run("m3", "ses_2", "assistant", 1, time + 5_000, JSON.stringify({ model: { id: "test-model-2" } }));
    const part = db.prepare("insert into session_part values (?, 's', ?, ?, null, ?, ?)");
    const tool = (id: string, at: number, name: string, state: object) =>
      part.run(id, at, "tool", time + at * 1_000, JSON.stringify({ name, state: { status: "completed", ...state }, time: { ran: time + at * 1_000, completed: time + at * 1_000 + 500 } }));
    part.run("m2", 1, "reasoning", time + 1_000, JSON.stringify({ text: "PRIVATE REASONING", time: { created: time + 1_000, completed: time + 1_800 } }));
    const patch = "Index: a.ts\n===\n--- a.ts\n+++ a.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n";
    tool("m2", 2, "patch", { input: { patchText: "" }, metadata: { files: [{ file: "a.ts", status: "modified", patch }] } });
    tool("m2", 3, "shell", { input: { command: "npm test" }, content: [{ type: "text", text: "1 failed" }], metadata: { exit: 1 } });
    tool("m2", 4, "read", { status: "error", input: { path: "gone.ts" }, error: { message: "missing" } });
    tool("m3", 6, "webfetch", { input: { url: "https://docs.example.com/x" } });
    db.close();
    vi.stubEnv("XDG_DATA_HOME", home);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true });
  });

  test("lists sessions a person started that have a reply", async () => {
    expect(await opencode.list()).toMatchObject([{ id: "ses_1", title: "Add a cache", cwd: "/work/app" }]);
  });

  test("reads actions, results, and the subagent's own session", async () => {
    const [ref] = await opencode.list();
    const session = await capture(opencode, ref!);
    expect(formatSession(session)).not.toContain("PRIVATE REASONING");
    expect(session.header.model).toBe("test-model-1");
    expect(new Set(session.events.filter((event) => event.model).map(({ agent, model }) => `${agent} ${model}`))).toEqual(new Set(["main test-model-1", "ses_2 test-model-2"]));
    expect(session.events.map(line)).toMatchSnapshot();
  });
});
