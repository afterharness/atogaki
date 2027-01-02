import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { formatSession, type SessionEvent } from "@atogaki/schema";
import { antigravity, capture } from "../src/index.js";
import { proto } from "./proto.js";

const time = Date.parse("2026-01-05T10:00:00.000Z") / 1000;
let app: string;
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "atogaki-"));
  app = join(home, ".gemini", "antigravity-cli");
  vi.stubEnv("HOME", home);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true });
});

const line = ({ id: _id, t, ms, kind, agent, parent: _parent, ...rest }: SessionEvent) => `${t} ${ms ?? "-"} ${agent} ${kind} ${JSON.stringify(rest)}`;

type Fields = Parameters<typeof proto>;
interface Step {
  type: number;
  status?: number;
  /** Seconds since the session began. */
  at: number;
  to?: number;
  call?: [name: string, args: object];
  source?: number;
  payload: Fields;
}

const at = (seconds: number): Buffer => proto([1, time + seconds], [2, 5_000_000]);
const prompt = (text: string, seconds: number, source = 4): Step => ({ type: 14, at: seconds, source, payload: [[19, proto([2, text])]] });
const reply = (text: string, seconds: number, ...more: Fields): Step => ({ type: 15, at: seconds, to: seconds, payload: [[20, proto(...(text ? ([[1, text]] as Fields) : []), ...more)]] });

/** A tool step as versions since 1.1 save it, with what the tool says came of it. */
const tool = (name: string, args: object, [from, to]: [number, number], text: string, result?: [type: string, Buffer], status = 3): Step => ({
  type: 132,
  status,
  at: from,
  to,
  call: [name, args],
  payload: [[140, proto([2, proto([1, text], ...(result ? ([[6, proto([1, `type.googleapis.com/${result[0]}`], [2, result[1]])]] as Fields) : []))])]],
});

const diff = (...lines: [text: string, type: number][]): Buffer => proto([3, proto(...lines.map(([text, type]): [number, Buffer] => [3, proto([1, text], [2, type])]))]);

/** Saves a conversation the way the CLI does. */
function save(id: string, steps: Step[], about: Fields = [], folder = app): string {
  const path = join(folder, "conversations", `${id}.db`);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    create table steps (idx integer primary key, step_type integer, status integer, metadata blob, error_details blob, step_payload blob);
    create table gen_metadata (idx integer primary key, data blob);
    create table trajectory_metadata_blob (id text, data blob);
  `);
  const row = db.prepare("insert into steps values (?, ?, ?, ?, null, ?)");
  for (const [index, { type, status = 3, at: from, to, call, source, payload }] of steps.entries()) {
    const metadata = proto([1, at(from)], ...(source ? ([[3, source]] as Fields) : []), ...(call ? ([[4, proto([1, `c${index}`], [2, call[0]], [3, JSON.stringify(call[1])])]] as Fields) : []), ...(to === undefined ? [] : ([[8, at(to)]] as Fields)));
    row.run(index, type, status, metadata, proto([1, type], [4, status], ...payload));
  }
  const replies = steps.flatMap(({ type }, index) => (type === 15 ? [index] : []));
  db.prepare("insert into gen_metadata values (0, ?)").run(proto([1, proto([19, "test-model-1"], [21, "Test Model 1"])], [2, Buffer.from(replies)]));
  db.prepare("insert into trajectory_metadata_blob values ('main', ?)").run(proto([1, proto([1, "file:///work/app"])], ...about));
  db.close();
  return path;
}

const core = "exa.cortex.core.tools";

test("reads a conversation with its subagent, by what each tool says came of it", async () => {
  save("main", [
    prompt("Make the parser accept empty input", 0),
    reply("Let me look.", 1, [3, "PRIVATE REASONING"], [11, proto([1, 2])]),
    tool("read_file", { Path: "/work/app/src/parser.ts" }, [3, 4], "text"),
    tool("run_command", { CommandLine: "npm test" }, [5, 8], "Command exited with code 1.\n\nCommand output:\n1 failed\n", [`${core}.RunCommand`, proto([1, 1])]),
    tool("edit_file", { Path: "/work/app/src/parser.ts", Target: "a", Replacement: "b" }, [9, 10], "Made 1 replacement", [`${core}.FileEdit`, proto([1, 3], [3, diff(["one\n", 3], ["a\n", 2], ["b\n", 1], ["", 3])])]),
    tool("write_file", { Path: "/work/app/NOTES.md", Content: "x" }, [11, 12], "Created file.", [`${core}.FileEdit`, proto([1, 1], [3, diff(["# Notes", 1], ["", 1])])]),
    tool("edit_file", { Path: "/work/app/src/parser.ts", Target: "gone", Replacement: "b" }, [13, 14], "target content not found", undefined, 7),
    tool("run_command", { CommandLine: "npm run build" }, [15, 16], "Tool is running as a background task with task id: main/task-7", [`${core}.RunCommand`, proto([5, "zsh"])]),
    { ...tool("run_command", { CommandLine: "git push" }, [17, 18], "", undefined, 7), payload: [[31, proto([9, "user denied permission to run command:\ngit push"])]] },
    { ...tool("run_command", { CommandLine: "rm -r out" }, [19, 20], "", undefined, 6), payload: [[147, proto([2, proto([21, proto([2, 1])])])]] },
    tool("invoke_subagent", { TypeName: "research", Role: "Docs Checker", Prompt: "Check the docs" }, [21, 22], "Created", [`${core}.InvokeSubagent`, proto([2, proto([1, "helper"])])]),
    { type: 101, at: 30, payload: [[114, proto([1, '[Message] content=Task id "main/task-7" finished with result:\nDuration: 15s\nCommand exited with code 0.\n\nCommand output:\nbuilt\n\nLog: file:///work/task.log'])]] },
    prompt("A turn that the system began", 31, 5),
    reply("Empty input now parses.", 32),
  ]);
  save("helper", [prompt("Check the docs", 22), tool("view_file", { AbsolutePath: "/work/app/README.md" }, [24, 25], "text"), reply("The docs are fine.", 26)], [[5, "main"], [8, proto([1, "research"])]]);
  const refs = await antigravity.list();
  expect(refs).toMatchObject([{ id: "main", cwd: "/work/app", title: "Make the parser accept empty input" }]);
  const session = await capture(antigravity, refs[0]!);
  expect(formatSession(session)).not.toContain("PRIVATE REASONING");
  expect(new Set(session.events.map((event) => event.id)).size).toBe(session.events.length);
  expect(session.events.map(line)).toMatchSnapshot("events");
});

test("reads tools in the formats of older versions, on their own and inside a result", async () => {
  const run = (code: number, output: string) => proto([6, code], [21, proto([1, output])]);
  const action = proto([2, proto([1, proto([2, diff(["a", 2], ["b", 1])])])]);
  save("older", [
    prompt("Fix it", 0),
    { type: 21, at: 1, to: 2, call: ["run_command", { CommandLine: "npm test", Cwd: "/work/app" }], payload: [[28, run(0, "1 passed")]] },
    tool("run_command", { CommandLine: "npm run lint" }, [3, 4], "The command failed", ["gemini_coder.Step", proto([28, run(2, "2 errors")])]),
    { type: 5, at: 5, to: 6, call: ["replace_file_content", { TargetFile: "/work/app/a.ts", TargetContent: "x", ReplacementContent: "y" }], payload: [[10, action]] },
    { type: 38, at: 7, to: 8, call: ["call_mcp_tool", { ServerName: "tracker", ToolName: "get_issue", Arguments: { query: "status" } }], payload: [[47, proto([3, "fine"])]] },
  ]);
  const [ref] = await antigravity.list();
  expect((await capture(antigravity, ref!)).events.map(line)).toMatchSnapshot("events");
});

test("looks up the middle of a long output in the session's own folder, and nowhere else", async () => {
  const cut = "Command exited with code 1.\n\nCommand output:\nstart\n<truncated 9000 bytes>\nend\n";
  const path = save("long", [
    prompt("Run the tests", 0),
    tool("run_command", { CommandLine: "npm test" }, [1, 2], cut, [`${core}.RunCommand`, proto([1, 1])]),
    { ...tool("run_command", { CommandLine: "npm run lint" }, [3, 4], ""), payload: [[140, proto([2, proto([1, cut], [7, `file://${join(home, "secret.txt")}`])])]] },
  ]);
  writeFileSync(join(home, "secret.txt"), "a secret");
  const step = join(app, "brain", "long", ".system_generated", "steps", "1");
  mkdirSync(step, { recursive: true });
  writeFileSync(join(step, "output.txt"), "Command exited with code 1.\n\nCommand output:\nstart\nFAIL the middle\nend\n");
  const ref = await antigravity.open(path);
  const tails = (await capture(antigravity, ref!)).events.flatMap((event) => (event.kind === "shell" ? [event.tail] : []));
  expect(tails).toEqual([["start", "FAIL the middle", "end"], ["start", "<truncated 9000 bytes>", "end"]]);
});

test("lists a conversation once that two apps have, and one from before databases by its transcript", async () => {
  save("shared", [prompt("Fix it", 0)], [], join(home, ".gemini", "antigravity"));
  save("shared", [prompt("Fix it", 0)]);
  save("unasked", [prompt("/compact", 0)]);
  const logs = join(app, "brain", "older", ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, "transcript_full.jsonl"), JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-01-05T10:00:00Z", content: "Explain the parser" }));
  const index = new DatabaseSync(join(app, "conversation_summaries.db"));
  index.exec("create table conversation_summaries (conversation_id text, title text, workspace_uris text, parent_conversation_id text)");
  index.prepare("insert into conversation_summaries values ('older', 'The parser', ?, '')").run(JSON.stringify(["file:///work/my%20app"]));
  index.close();
  const refs = (await antigravity.list()).sort((a, b) => a.id.localeCompare(b.id));
  expect(refs.map(({ id, title, cwd }) => [id, title, cwd])).toEqual([
    ["older", "The parser", "/work/my app"],
    ["shared", "Fix it", "/work/app"],
  ]);
});

test("leaves files alone that are not conversations of Antigravity", async () => {
  writeFileSync(join(home, "a.db"), "no database");
  new DatabaseSync(join(home, "b.db")).close();
  expect(await antigravity.open(join(home, "a.db"))).toBeNull();
  expect(await antigravity.open(join(home, "b.db"))).toBeNull();
});
