import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { formatSession, type SessionEvent } from "@atogaki/schema";
import { capture, grok } from "../src/index.js";

const time = Date.parse("2026-01-05T10:00:00.000Z");
const KEYS = "create table ItemTable (key text unique, value blob); create table cursorDiskKV (key text unique, value blob);";
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "atogaki-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("GROK_HOME", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true });
});

const line = ({ id: _id, t, ms, kind, agent, parent: _parent, ...rest }: SessionEvent) => `${t} ${ms ?? "-"} ${agent} ${kind} ${JSON.stringify(rest)}`;

function varint(value: number): Buffer {
  const bytes: number[] = [];
  for (let rest = value; ; rest = Math.floor(rest / 128)) {
    if (rest < 128) return Buffer.from([...bytes, rest]);
    bytes.push((rest % 128) + 128);
  }
}

/** Writes a protobuf message from its fields, which are numbers, text, or other messages. */
const proto = (...fields: [number, number | string | Buffer][]): Buffer =>
  Buffer.concat(
    fields.flatMap(([number, value]) => {
      if (typeof value === "number") return [varint(number * 8), varint(value)];
      const data = Buffer.from(value);
      return [varint(number * 8 + 2), varint(data.length), data];
    }),
  );

type Step = { think: string } | { say: string } | { call: string; tool: number; name: string; args: object; result: Buffer; text: string; from: number; to: number };
type Turn = { prompt: string; at: number; own?: boolean; steps: Step[] };

/** Builds a chat of the app. The newer layout lists its turns in rows, not in its state. */
function chat(folder: string, id: string, turns: Turn[], { rows = false, origin = "host-native" } = {}): void {
  const dir = join(folder, "sessions", id);
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "session.sqlite"));
  db.exec(KEYS);
  const disk = db.prepare("insert or ignore into cursorDiskKV values (?, ?)");
  const put = (data: Buffer) => {
    const hash = createHash("sha256").update(data).digest();
    disk.run(`agentKv:blob:${hash.toString("hex")}`, data);
    return hash;
  };
  const message = (role: string, content: object[]) => put(Buffer.from(JSON.stringify({ role, content })));
  const ms = (seconds: number) => time + seconds * 1000;
  const ids = turns.map(({ prompt, at, own, steps }) => {
    const said = put(proto([1, prompt], ...(own ? ([[5, 1]] as [number, number][]) : []), [25, ms(at)]));
    const list = steps.map((step) => {
      if ("think" in step) return put(proto([3, proto([1, step.think], [3, ms(at + 1)], [4, ms(at + 2)])]));
      if ("say" in step) return put(proto([1, proto([1, step.say], [2, ms(at + 2)])]));
      message("assistant", [{ type: "tool-call", toolCallId: step.call, toolName: step.name, args: step.args, providerOptions: { cursor: { modelName: "test-model-1" } } }]);
      message("tool", [{ type: "tool-result", toolCallId: step.call, toolName: step.name, result: step.text }]);
      return put(proto([2, proto([step.tool, proto([2, step.result])], [57, step.call], [59, ms(step.from)], [60, ms(step.to)])]));
    });
    return put(proto([1, proto([1, said], ...list.map((step): [number, Buffer] => [2, step]), [3, `request-${at}`])]));
  });
  const workspace: [number, string] = [9, "file:///work/app"];
  let root = proto(...ids.map((turn): [number, Buffer] => [8, turn]), workspace);
  if (rows) {
    for (const [index, turn] of ids.slice(0, -1).entries()) disk.run(`agentHost:turns:${String(index).padStart(12, "0")}`, Buffer.concat([turn, Buffer.from([0, 0])]));
    const header = Buffer.from(JSON.stringify({ turns: [0, ids.length - 1], lastTurn: ids.at(-1)?.toString("hex") }));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(header.length);
    root = Buffer.concat([length, header, proto(workspace)]);
  }
  const item = db.prepare("insert into ItemTable values (?, ?)");
  item.run("agentHost:sessionManifest", JSON.stringify({ latestRootBlobIdHex: put(root).toString("hex"), origin }));
  item.run("agentHost:listingProjection", JSON.stringify({ title: `Title of ${id}` }));
  db.close();
}

const ok = proto([1, proto([1, "x"])]);
const shell = (call: string, command: string, code: number, output: string, from: number): Step => ({ call, tool: 1, name: "Shell", args: { command }, result: ok, text: `Exit code: ${code}\n\nCommand output:\n\n\`\`\`\n${output}\n\`\`\`\n\nCommand completed in 9 ms.`, from, to: from + 3 });

const TURNS: Turn[] = [
  {
    prompt: "Make the parser accept empty input",
    at: 0,
    steps: [
      { think: "PRIVATE REASONING" },
      { say: "Let me look." },
      { call: "c1", tool: 8, name: "Read", args: { path: "/work/app/src/parser.ts" }, result: ok, text: "text", from: 3, to: 4 },
      shell("c2", "npm test", 1, "1 failed", 5),
      { call: "c3", tool: 12, name: "StrReplace", args: { path: "/work/app/src/parser.ts", old_string: "a", new_string: "b" }, result: proto([1, proto([5, "--- a\n+++ b\n@@ -1,2 +1,2 @@\n one\n-a\n+b\n"])]), text: "updated", from: 9, to: 10 },
      { call: "c4", tool: 1, name: "Shell", args: { command: "git push" }, result: proto([4, proto([1, "no"])]), text: "Rejected", from: 11, to: 12 },
      { call: "c5", tool: 15, name: "CallDynamicTool", args: { namespace: "tracker", toolName: "get_issue", arguments: { query: "status" } }, result: ok, text: "fine", from: 13, to: 14 },
      { call: "c6", tool: 5, name: "CallDynamicTool", args: { namespace: "cursor", toolName: "Grep", arguments: { pattern: "parse" } }, result: ok, text: "fine", from: 15, to: 16 },
      { call: "c7", tool: 19, name: "Task", args: { description: "Check the docs" }, result: ok, text: "The docs are fine.", from: 17, to: 25 },
    ],
  },
  { prompt: "A task in the background is done", at: 30, own: true, steps: [{ say: "Empty input now parses." }] },
];

const CHILD: Turn[] = [{ prompt: "Check the docs", at: 18, steps: [{ call: "s1", tool: 8, name: "Read", args: { path: "/work/app/README.md" }, result: ok, text: "text", from: 20, to: 21 }] }];

test.each([
  ["the older layout, of the CLI", "agent-host", false],
  ["the newer layout, of the app", "agent-host-daemon", true],
])("reads a chat in %s, with its subagent", async (_name, folder, rows) => {
  const root = join(home, ".grok", folder);
  chat(root, "main", TURNS, { rows });
  chat(root, "helper", CHILD, { rows });
  const db = new DatabaseSync(join(root, "data.sqlite"));
  db.exec(KEYS);
  db.prepare("insert into ItemTable values (?, ?)").run("agentHostDaemon:execConfig:helper", JSON.stringify({ parent: { parentSessionId: "main", parentToolCallId: "c7" } }));
  db.close();
  const refs = await grok.list();
  expect(refs).toMatchObject([{ id: "main", title: "Title of main", cwd: "/work/app" }]);
  const session = await capture(grok, refs[0]!);
  expect(formatSession(session)).not.toContain("PRIVATE REASONING");
  expect(new Set(session.events.map((event) => event.id)).size).toBe(session.events.length);
  // Both layouts hold the same chat.
  expect(session.events.map(line)).toMatchSnapshot("events");
});

test("reads what the CLI saved before it copied a session, and then the rest from the copy", async () => {
  cpSync(fileURLToPath(new URL("./fixtures/grok/sessions", import.meta.url)), join(home, ".grok", "sessions"), { recursive: true });
  chat(join(home, ".grok", "agent-host"), "grok-fixture", [{ prompt: "Thanks", at: 52, steps: [{ say: "You're welcome." }] }, { prompt: "Now ship it", at: 600, steps: [{ say: "Shipped." }] }], { origin: "migrated-from-renderer-cas" });
  const refs = await grok.list();
  expect(refs.map(({ id }) => id)).toEqual(["grok-fixture"]);
  const prompts = (await capture(grok, refs[0]!)).events.flatMap((event) => (event.kind === "prompt" ? [event.text] : []));
  expect(prompts).toEqual(["Make the parser accept empty input", "Thanks", "Now ship it"]);
});

test("leaves files alone that are not sessions of Grok Build", async () => {
  writeFileSync(join(home, "session.sqlite"), "no database");
  expect(await grok.open(join(home, "session.sqlite"))).toBeNull();
  chat(join(home, ".grok", "agent-host"), "empty", []);
  expect(await grok.list()).toEqual([]);
});
