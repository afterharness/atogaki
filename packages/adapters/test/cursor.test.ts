import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { formatSession, type SessionEvent } from "@atogaki/schema";
import { userFolder } from "../src/cursor/ide.js";
import { capture, cursor } from "../src/index.js";
import { proto } from "./proto.js";

const time = Date.parse("2026-01-05T10:00:00.000Z");
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "atogaki-"));
  vi.stubEnv("HOME", home);
  for (const name of ["XDG_CONFIG_HOME", "CURSOR_CONFIG_DIR"]) vi.stubEnv(name, "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true });
});

function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** Makes a database, with the folder it is in. */
function database(path: string, tables: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(tables);
  return db;
}

const KEYS = "create table ItemTable (key text unique on conflict replace, value blob); create table cursorDiskKV (key text unique on conflict replace, value blob);";

const line = ({ id: _id, t, ms, kind, agent, parent: _parent, ...rest }: SessionEvent) => `${t} ${ms ?? "-"} ${agent} ${kind} ${JSON.stringify(rest)}`;

/** Builds the editor's database, with a chat of 2026, its subagent, a draft, and a chat of 2025. */
function editor(): void {
  const db = database(join(userFolder(), "globalStorage", "state.vscdb"), KEYS);
  const item = db.prepare("insert into ItemTable values (?, ?)");
  const disk = db.prepare("insert into cursorDiskKV values (?, ?)");
  const head = (composerId: string, more: object = {}) => ({ composerId, createdAt: time, lastUpdatedAt: time + 60_000, workspaceIdentifier: { id: "w1", uri: { fsPath: "/work/app" } }, ...more });
  item.run("composer.composerHeaders", JSON.stringify({ allComposers: [head("new", { name: "Accept empty input" }), head("child"), head("draft")] }));
  const chat = (id: string, data: object, bubbles: object[]) => {
    const ids = bubbles.map((_, index) => `b${index + 1}`);
    disk.run(`composerData:${id}`, JSON.stringify({ composerId: id, fullConversationHeadersOnly: ids.map((bubbleId) => ({ bubbleId })), ...data }));
    // Rows are not in the order of the chat.
    for (const [index, bubble] of [...bubbles.entries()].reverse()) disk.run(`bubbleId:${id}:${ids[index]}`, JSON.stringify(bubble));
  };
  const at = (seconds: number) => ({ type: 2, createdAt: new Date(time + seconds * 1000).toISOString() });
  const tool = (name: string, params: object, result: object | null, more: object = {}) => ({
    toolFormerData: { name, status: "completed", params: JSON.stringify(params), ...(result ? { result: JSON.stringify(result) } : {}), ...more },
  });
  chat("draft", {}, []);
  chat("new", { modelConfig: { modelName: "default" }, subagentComposerIds: ["child"] }, [
    { ...at(0), type: 1, text: "Make the parser accept empty input" },
    { ...at(1), capabilityType: 30, thinking: { text: "PRIVATE REASONING" }, thinkingDurationMs: 800, modelInfo: { modelName: "test-model-1" } },
    { ...at(2), ...tool("read_file_v2", { targetFile: "/work/app/src/parser.ts" }, { contents: "" }) },
    { ...at(3), ...tool("ripgrep_raw_search", { pattern: "parse\\(" }, null, { additionalData: { totalMatches: 2 } }) },
    { ...at(4), ...tool("run_terminal_command_v2", { command: "npm test", cwd: "" }, { output: "1 failed", exitCode: 1, rejected: false }) },
    { ...at(8), ...tool("edit_file_v2", { relativeWorkspacePath: "/work/app/src/parser.ts" }, { beforeContentId: "composer.content.a", afterContentId: "composer.content.b" }) },
    { ...at(9), ...tool("edit_file_v2", { relativeWorkspacePath: "/work/app/src/nope.ts" }, null, { status: "error" }) },
    { ...at(10), ...tool("run_terminal_command_v2", { command: "npm test" }, { output: "4 passed", rejected: false }, { additionalData: { status: "success" } }) },
    { ...at(12), ...tool("run_terminal_command_v2", { command: "git push" }, { output: "", rejected: true }) },
    { ...at(13), ...tool("task_v2", { description: "Check the docs" }, { agentId: "child" }) },
    { ...at(20), ...tool("read_lints", { paths: ["src/parser.ts"] }, {}) },
    { ...at(21), text: "Empty input now parses." },
  ]);
  chat("child", {}, [
    { ...at(14), type: 1, text: "Check the docs" },
    { ...at(16), ...tool("read_file_v2", { targetFile: "/work/app/README.md" }, { contents: "" }) },
  ]);
  disk.run("composer.content.a", ["one", "two", "three", "four", "function parse(text) {", "  return read(text);", "}", ""].join("\n"));
  disk.run("composer.content.b", ["one", "two", "three", "four", "function parse(text) {", "  if (!text) return [];", "  return read(text);", "}", ""].join("\n"));

  // In 2025, messages had no times, and only the folder's own database listed the chat.
  chat("old", { name: "Add a changelog", newlyCreatedFiles: [{ uri: { path: "/work/old/CHANGELOG.md" } }] }, [
    { type: 1, text: "Add a changelog" },
    { type: 2, text: "Adding one." },
    { type: 2, ...tool("edit_file", { relativeWorkspacePath: "CHANGELOG.md" }, { diff: { chunks: [{ diffString: "+# Changelog" }] }, isApplied: true }, { rawArgs: "{}" }) },
    { type: 2, ...tool("run_terminal_cmd", { command: "npm run build" }, { output: "done", exitCodeV2: 0 }) },
  ]);
  db.close();
  const folder = join(userFolder(), "workspaceStorage", "w0");
  write(join(folder, "workspace.json"), JSON.stringify({ folder: "file:///work/old" }));
  const index = database(join(folder, "state.vscdb"), KEYS);
  index.prepare("insert into ItemTable values (?, ?)").run("composer.composerData", JSON.stringify({ allComposers: [{ composerId: "old", createdAt: time - 1000 }] }));
  index.close();
}

test("lists the chats of the editor that were used, whichever index names them", async () => {
  editor();
  expect(await cursor.list()).toMatchObject([
    { id: "new", title: "Accept empty input", cwd: "/work/app", fidelity: { time: true } },
    { id: "old", title: "Add a changelog", cwd: "/work/old", fidelity: { time: false } },
  ]);
});

test("lists the chats of version 3.24, whose index is a table", async () => {
  editor();
  const db = new DatabaseSync(join(userFolder(), "globalStorage", "state.vscdb"));
  db.exec("delete from ItemTable; create table composerHeaders (composerId text, isSubagent integer, createdAt integer, lastUpdatedAt integer, value text)");
  const row = db.prepare("insert into composerHeaders values (?, ?, ?, ?, ?)");
  const value = JSON.stringify({ workspaceIdentifier: { uri: { fsPath: "/work/app" } } });
  row.run("new", 0, time, time + 60_000, value);
  row.run("child", 1, time, time + 60_000, value);
  db.close();
  expect((await cursor.list()).map(({ id, cwd }) => `${id} ${cwd}`)).toEqual(["new /work/app", "old /work/old"]);
});

test("reads a chat of the editor, with its subagent", async () => {
  editor();
  const [ref] = await cursor.list();
  const session = await capture(cursor, ref!);
  expect(formatSession(session)).not.toContain("PRIVATE REASONING");
  expect(session.events.map(line)).toMatchSnapshot();
});

test("reads a chat of 2025, in order though it has no times", async () => {
  editor();
  const session = await capture(cursor, (await cursor.list())[1]!);
  expect(session.header.fidelity.time).toBe(false);
  expect(session.events.map(line)).toMatchSnapshot();
});

const CHAT = "11111111-2222-4333-8444-555555555555";
const HELPER = "66666666-7777-4888-8999-000000000000";

/** Builds a chat of the CLI, whose first message has been summarized away since. */
function store(beside: object | null): string {
  const path = join(home, ".cursor", "chats", "0123", CHAT, "store.db");
  const db = database(path, "create table blobs (id text primary key, data blob); create table meta (key text primary key, value text);");
  const put = (data: Buffer) => {
    const id = createHash("sha256").update(data).digest();
    db.prepare("insert or ignore into blobs values (?, ?)").run(id.toString("hex"), data);
    return id;
  };
  const message = (role: string, content: unknown) => put(Buffer.from(JSON.stringify({ role, content })));
  const field = (number: number, data: Buffer) => Buffer.concat([Buffer.from([number * 8 + 2, data.length]), data]);
  const list = (ids: Buffer[]) => put(Buffer.concat([...ids.map((id) => field(1, id)), field(9, Buffer.from("file:///work/app"))]));
  const call = (toolCallId: string, toolName: string, args: object) => ({ type: "tool-call", toolCallId, toolName, args });
  const result = (toolCallId: string, text: string) => message("tool", [{ type: "tool-result", toolCallId, result: text }]);

  const system = message("system", "You are an agent.");
  const first = [
    system,
    message("user", "<user_info>\nOS Version: darwin\n</user_info>"),
    message("user", [{ type: "text", text: "<timestamp>Monday, Jan 5, 2026, 10:00 AM (UTC+0)</timestamp>" }, { type: "text", text: "<user_query>\nMake the parser accept empty input\n</user_query>" }]),
    message("assistant", [
      { type: "reasoning", text: "PRIVATE REASONING", providerOptions: { cursor: { modelName: "test-model-1" } } },
      call("c1", "Shell", { command: "npm test" }),
      call("c2", "Read", { path: "/work/app/gone.ts" }),
    ]),
    result("c1", "Exit code: 1\n\nCommand output:\n\n```\n```js\n1 failed\n```\n\n```\n\nCommand completed in 9 ms.\n\nShell state persists."),
    result("c2", "Error: File not found"),
  ];
  const then = [
    message("assistant", [call("c3", "StrReplace", { path: "/work/app/a.ts", old_string: "a", new_string: "b" }), call("c4", "Task", { description: "Check the docs" })]),
    result("c3", "The file /work/app/a.ts has been updated."),
    result("c4", `Agent ID: ${HELPER}\n\nThe docs are fine.`),
    message("assistant", [{ type: "text", text: "Empty input now parses." }]),
  ];
  list(first);
  const latest = list([system, message("user", "[Previous conversation summary] The person asked for a parser."), ...then]);
  db.prepare("insert into meta values ('0', ?)").run(Buffer.from(JSON.stringify({ agentId: CHAT, name: "Accept empty input", latestRootBlobId: latest.toString("hex") })).toString("hex"));
  db.close();
  if (beside) write(join(dirname(path), "meta.json"), JSON.stringify(beside));
  const rows = [{ role: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { path: "/work/app/README.md" } }] } }];
  write(join(home, ".cursor", "projects", "work-app", "agent-transcripts", CHAT, "subagents", `${HELPER}.jsonl`), rows.map((row) => JSON.stringify(row)).join("\n"));
  return path;
}

test("reads a chat of the CLI, with what was summarized away and its subagent", async () => {
  store({ cwd: "/work/app" });
  const refs = await cursor.list();
  expect(refs).toMatchObject([{ id: CHAT, title: "Accept empty input", cwd: "/work/app", fidelity: { time: false, output: true } }]);
  const session = await capture(cursor, refs[0]!);
  expect(formatSession(session)).not.toContain("PRIVATE REASONING");
  expect(session.events.map(line)).toMatchSnapshot();
});

/** Saves a chat the way the CLI of December 2026 does, with the details of each result for programs. */
function save(id: string, meta: object, messages: object[]): void {
  const db = database(join(home, ".cursor", "chats", "0123", id, "store.db"), "create table blobs (id text primary key, data blob); create table meta (key text primary key, value text);");
  const put = (data: Buffer) => {
    const hash = createHash("sha256").update(data).digest();
    db.prepare("insert or ignore into blobs values (?, ?)").run(hash.toString("hex"), data);
    return hash;
  };
  put(proto(...messages.map((message): [number, Buffer] => [1, put(Buffer.from(JSON.stringify(message)))]), [9, "file:///work/app"]));
  db.prepare("insert into meta values ('0', ?)").run(Buffer.from(JSON.stringify({ agentId: id, ...meta })).toString("hex"));
  db.close();
}

test("reads the details that newer versions of the CLI save, and a subagent from its own store", async () => {
  const native = (toolName: string, args: object) => ["CallDynamicTool", { namespace: "cursor", toolName, arguments: args }] as const;
  const asks = (...calls: (readonly [string, object])[]) => ({ role: "assistant", content: calls.map(([toolName, args], index) => ({ type: "tool-call", toolCallId: `${toolName}${index}${JSON.stringify(args).length}`, toolName, args })) });
  const step = (call: readonly [string, object], text: string, output: object, isError = false) => {
    const asked = asks(call);
    return [asked, { role: "tool", content: [{ type: "tool-result", toolCallId: asked.content[0]!.toolCallId, result: text }], providerOptions: { cursor: { highLevelToolCallResult: { output, isError } } } }];
  };
  const query = (text: string) => ({ role: "user", content: `<user_query>${text}</user_query>` });
  const todos = (...done: string[]) => ["Look", "Fix"].map((content, index) => ({ id: String(index), content, status: done[index] }));
  save("main", { name: "Accept empty input" }, [
    query("Make the parser accept empty input"),
    ...step(native("TodoWrite", { merge: false, todos: todos("in_progress", "pending") }), "Updated", { success: { todos: todos("in_progress", "pending") } }),
    ...step(["Shell", { command: "git push" }], "Rejected: not now", { rejected: { command: "git push", reason: "not now" } }, true),
    ...step(["StrReplace", { path: "/work/app/a.ts", old_string: "two", new_string: "2" }], "Updated", { success: { beforeFullFileContent: "one\ntwo\n", afterFullFileContent: "one\n2\n" } }),
    ...step(["Write", { path: "/work/app/b.ts", contents: "new\n" }], "Wrote", { success: { afterFullFileContent: "new\n" } }),
    ...step(native("TodoWrite", { merge: true, todos: [{ id: "0", status: "completed" }] }), "Updated", { success: { todos: todos("completed", "pending"), wasMerge: true } }),
    ...step(native("Shell", { command: "npm test" }), "Exit code: 1\n\nCommand output:\n\n```\n1 failed\n```\n", { failure: { exitCode: 1 } }),
    ...step(native("Task", { description: "Check the docs" }), "The docs are fine.", { success: { agentId: "helper" } }),
  ]);
  save("helper", { subagentInfo: { parentAgentId: "main", typeName: "explore" } }, [query("Check the docs"), ...step(["Read", { path: "/work/app/README.md" }], "text", { success: {} })]);
  const refs = await cursor.list();
  expect(refs.map(({ id }) => id)).toEqual(["main"]);
  const session = await capture(cursor, refs[0]!);
  expect(formatSession(session)).not.toContain("not now");
  expect(session.events.map(line)).toMatchSnapshot();
});

test("takes the folder of a CLI chat from its store when nothing beside it names one", async () => {
  expect(await cursor.open(store(null))).toMatchObject({ id: CHAT, cwd: "/work/app" });
});

test("uses a transcript only when nothing else is left of a chat", async () => {
  const transcript = (id: string, path: string) =>
    write(
      join(home, ".cursor", "projects", "work-my-app", "agent-transcripts", id, `${id}.jsonl`),
      [
        { role: "user", message: { content: [{ type: "text", text: "<user_query>Hello</user_query>" }] } },
        { role: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { path } }] } },
      ].map((row) => JSON.stringify(row)).join("\n"),
    );
  store({ cwd: "/work/app" });
  transcript(CHAT, "/work/my.app/a.ts");
  transcript("found", "/work/my.app/a.ts");
  transcript("lost", "/elsewhere/a.ts");
  const refs = new Map((await cursor.list()).map((ref) => [ref.id, ref]));
  expect([...refs.keys()].sort()).toEqual([CHAT, "found", "lost"].sort());
  expect(refs.get(CHAT)?.path).toMatch(/store\.db$/);
  expect(refs.get("found")?.cwd).toBe("/work/my.app");
  expect(refs.get("lost")?.cwd).toBeUndefined();
});

test("leaves databases alone that are not chats of the CLI", async () => {
  const path = join(home, "store.db");
  database(path, "create table other (id text)").close();
  expect(await cursor.open(path)).toBeNull();
  expect(await cursor.open(write(join(home, "broken", "store.db"), "no database"))).toBeNull();
});
