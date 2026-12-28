import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { formatSession, parseSession, type SessionEvent } from "@ekonte/schema";
import { capture, claudeCode, codex, type Adapter } from "../src/index.js";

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

test("adapters reject each other's files", async () => {
  expect(await codex.open(fixture("claude-code/fixture-claude.jsonl"))).toBeNull();
  expect(await claudeCode.open(fixture("codex/rollout-2025.jsonl"))).toBeNull();
});
