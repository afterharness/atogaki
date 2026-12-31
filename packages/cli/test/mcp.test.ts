import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import * as sdk from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport, type StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import { isReadable, Projects } from "@atogaki/library";
import type { Storyboard } from "@atogaki/schema";
import { createServer } from "../src/mcp/server.js";
import type { BoardView } from "../src/mcp/view.js";
import { approve, openProject, textHash } from "../src/store.js";

const FIXTURE = readFileSync(new URL("../../adapters/test/fixtures/claude-code/fixture-claude.jsonl", import.meta.url), "utf8");
const saved = { ...process.env };

let root: string;
let repo: string;
let client: Client;
let connection: StdioServerHandle;

/** Saves a session as Claude Code would, with the folder that it ran in. */
function saveSession(id: string, cwd: string, title: string): void {
  const dir = join(root, "claude", "projects", id);
  mkdirSync(dir, { recursive: true });
  const rows = FIXTURE.replaceAll("/Users/sam/code/api", cwd).replaceAll("fixture-claude", id).trimEnd();
  writeFileSync(join(dir, `${id}.jsonl`), `${rows}\n${JSON.stringify({ type: "ai-title", aiTitle: title, sessionId: id })}\n`);
}

const policy = (folder: string, value: unknown) => {
  mkdirSync(join(folder, ".atogaki"), { recursive: true });
  writeFileSync(join(folder, ".atogaki", "policy.json"), JSON.stringify(value));
};

async function connect(era: "legacy" | "modern", folder = repo): Promise<void> {
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  connection = serveStdio(() => createServer(sdk, { version: "1.2.3", folder }), { transport: theirs });
  client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode: era === "legacy" ? "legacy" : { pin: "2026-07-28" } } });
  await client.connect(ours);
}

/** Calls a tool, and gives what it says in both forms. */
async function call<T = BoardView>(name: string, args: Record<string, unknown> = {}): Promise<{ data: T; text: string; failed: boolean }> {
  const { structuredContent, content, isError } = await client.callTool({ name, arguments: args });
  return { data: structuredContent as T, text: (content as { text: string }[]).map(({ text }) => text).join("\n"), failed: isError === true };
}

const storyboard = (project: string) => join(root, "home", "sessions", project, "storyboard.json");
const versions = async (project: string) => (await new Projects(join(root, "home")).list(project)).filter(isReadable);

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "atogaki-")));
  repo = join(root, "repo");
  mkdirSync(join(repo, "packages", "api"), { recursive: true });
  mkdirSync(join(root, "other"));
  // Nothing of the developer's own may be found, or touched.
  Object.assign(process.env, { HOME: root, ATOGAKI_HOME: join(root, "home"), CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: join(root, "codex"), PI_CODING_AGENT_DIR: join(root, "pi"), XDG_DATA_HOME: join(root, "data") });
  saveSession("mine", repo, "Add rate limiting for heron");
  saveSession("elsewhere", join(root, "other"), "Secret project");
  await connect("modern");
});

afterEach(async () => {
  await client.close();
  await connection.close();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

describe("the server", () => {
  it.each(["legacy", "modern"] as const)("offers its tools to %s clients, with the rules", async (era) => {
    await client.close();
    await connect(era);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual(["edit_storyboard", "get_storyboard", "list_looks", "list_sessions", "plan_video"]);
    expect(tools.filter(({ annotations }) => annotations?.readOnlyHint).map(({ name }) => name).sort()).toEqual(["get_storyboard", "list_looks", "list_sessions"]);
    expect(client.getInstructions()).toContain("Approval is theirs alone");
    expect((await call("plan_video", { session: "latest" })).data).toMatchObject({ project: "mine", version: 1, approved: false });
  });

  it("has no tool that takes or gives an approval code", async () => {
    const { tools } = await client.listTools();
    for (const { inputSchema } of tools) expect(Object.keys(inputSchema.properties ?? {}).filter((name) => /approv|code/i.test(name))).toEqual([]);
    const { data, text } = await call("plan_video", { session: "latest" });
    expect(JSON.stringify(data) + text).not.toContain(textHash((await openProject(storyboard("mine"))).board));
  });

  it("writes nothing but messages to its output", async () => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const direct = vi.spyOn(process.stdout, "write");
    let written = "";
    output.on("data", (chunk: Buffer) => (written += chunk));
    const served = serveStdio(() => createServer(sdk, { version: "1.2.3", folder: repo }), { transport: new StdioServerTransport(input, output) });
    const send = (message: object) => input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    send({ id: 0, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    send({ method: "notifications/initialized" });
    const calls: [string, object][] = [
      ["list_sessions", {}], ["list_looks", {}], ["plan_video", { session: "latest" }], ["get_storyboard", { project: "mine", detail: "text" }],
      ["edit_storyboard", { project: "mine", base_version: 1, edits: [{ kind: "set_seconds", step: "s1", seconds: 2 }] }], ["get_storyboard", { project: "nothing" }],
    ];
    calls.forEach(([name, args], index) => send({ id: index + 1, method: "tools/call", params: { name, arguments: args } }));
    await vi.waitFor(() => expect(written.split("\n").filter(Boolean)).toHaveLength(calls.length + 1), 20_000);
    const answers = written.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { id: number; result: { isError?: boolean } });
    expect(answers.filter(({ result }) => result.isError).map(({ id }) => id)).toEqual([calls.length]);
    expect(direct).not.toHaveBeenCalled();
    direct.mockRestore();
    await served.close();
  });
});

describe("list_sessions", () => {
  type Sessions = { sessions: { id: string; title: string | null }[]; notes: string[] };

  it("stays in the folder it is asked for, and the home folder does not open the rest", async () => {
    saveSession("below", join(repo, "packages", "api"), "Below");
    const { data } = await call<Sessions>("list_sessions");
    expect(data.sessions.map(({ id }) => id).sort()).toEqual(["below", "mine"]);
    expect((await call<Sessions>("list_sessions", { folder: "../other" })).data.sessions.map(({ id }) => id)).toEqual(["elsewhere"]);
    for (const folder of ["~", "/"]) expect((await call<Sessions>("list_sessions", { folder })).data.sessions).toEqual([]);
    expect((await call<Sessions>("list_sessions", { query: "BELOW", limit: 1 })).data.sessions).toHaveLength(1);
  });

  it("follows the policy of each folder", async () => {
    policy(repo, { blocklist: ["heron"] });
    expect((await call<Sessions>("list_sessions")).data.sessions[0]?.title).toBe("Add rate limiting for [name]");
    policy(repo, { policy: "abstract" });
    expect((await call<Sessions>("list_sessions")).data.sessions[0]?.title).toBeNull();
    policy(repo, { policy: "deny" });
    const { data, text } = await call<Sessions>("list_sessions");
    expect(data).toMatchObject({ sessions: [], notes: expect.arrayContaining([expect.stringContaining("not allowed")]) });
    expect(text).not.toContain("rate limiting");
  });
});

describe("plan_video", () => {
  it("never takes the latest session of another folder", async () => {
    mkdirSync(join(root, "empty"));
    const { failed, text } = await call("plan_video", { session: "latest", folder: join(root, "empty") });
    expect(failed).toBe(true);
    expect(text).toContain("no saved sessions");
  });

  it("goes by the policy, and says why", async () => {
    policy(repo, { policy: "abstract" });
    const { data, text } = await call("plan_video", { session: "latest" });
    expect(data).toMatchObject({ mode: "abstract", notes: [expect.stringContaining("Abstract mode: set by")] });
    expect(text).not.toContain("rate limiting");
    policy(repo, { policy: "deny" });
    for (const [name, args] of [["plan_video", { session: "latest" }], ["get_storyboard", { project: "mine" }], ["edit_storyboard", { project: "mine", base_version: 1, edits: [{ kind: "set_seconds", step: "s1", seconds: 1 }] }]] as const) {
      const denied = await call(name, args);
      expect(denied.failed).toBe(true);
      expect(denied.text).toMatch(/^videos are not allowed .*policy\.json$/);
    }
  });

  it("takes a look, but only one that is on this computer", async () => {
    expect((await call("plan_video", { session: "latest", look: { theme: "night", seed: 3 } })).data.look).toMatchObject({ pack: "core", theme: "night", seed: 3 });
    for (const [look, reason] of [[{ pack: "../mine" }, "no pack"], [{ with: ["nothing"] }, "no pack"], [{ theme: "./theme.json" }, "no theme"], [{ animations: ["core/nothing"] }, "core/nothing"]] as const) {
      const { failed, text } = await call("plan_video", { session: "latest", look });
      expect(failed).toBe(true);
      expect(text).toContain(reason);
    }
  });

  it("does not hand options to git", async () => {
    const { failed } = await call("plan_video", { session: "latest", commit: `--output=${join(root, "written")}` });
    expect(failed).toBe(true);
    expect(() => readFileSync(join(root, "written"))).toThrow();
  });
});

describe("a storyboard", () => {
  let planned: BoardView;
  const edit = (edits: object[], base_version = planned.version) => call("edit_storyboard", { project: "mine", base_version, edits });
  /** Changes the storyboard by hand. */
  const byHand = (change: (board: Storyboard) => void) => {
    const board = JSON.parse(readFileSync(storyboard("mine"), "utf8")) as Storyboard;
    change(board);
    writeFileSync(storyboard("mine"), JSON.stringify(board));
  };

  beforeEach(async () => {
    planned = (await call("plan_video", { session: "latest" })).data;
  });

  it("shows code and output only when asked", async () => {
    const steps = await call<BoardView & { text?: { text: string }[] }>("get_storyboard", { project: "mine" });
    const all = await call<BoardView & { text?: { text: string }[] }>("get_storyboard", { project: "mine", detail: "text" });
    expect(steps.data.text).toBeUndefined();
    const board = JSON.parse(readFileSync(storyboard("mine"), "utf8")) as Storyboard;
    const code = board.steps.flatMap((step) => (step.action === "edit" ? step.data.lines : [])).find(({ text }) => text.trim().length > 12)?.text as string;
    expect(all.data.text?.map(({ text }) => text)).toContain(code);
    expect(steps.text).not.toContain(code);
  });

  it("becomes a new version when it is edited, and the old one stays", async () => {
    const [, second] = planned.steps;
    const { data } = await edit([{ kind: "set_seconds", step: second!.id, seconds: 2.5 }, { kind: "set_look", theme: "night" }]);
    expect(data).toMatchObject({ version: 2, look: { theme: "night" } });
    expect(data.steps[1]?.seconds).toBe(2.5);
    expect((await versions("mine")).map(({ reason }) => reason)).toEqual(["planned", "edited"]);
    expect((await call("get_storyboard", { project: "mine", version: 1 })).data.steps).toEqual(planned.steps);
    expect((await openProject(storyboard("mine"))).board.theme).toBe("night");
  });

  it("cannot be reworded in any way", async () => {
    const before = readFileSync(storyboard("mine"), "utf8");
    const [first] = planned.steps;
    for (const change of [{ kind: "set_text", step: first!.id, text: "Better" }, { kind: "set_seconds", step: first!.id, seconds: 1, text: "Better" }, { kind: "set_look", title: "Better" }]) {
      expect((await edit([change])).failed).toBe(true);
    }
    expect(readFileSync(storyboard("mine"), "utf8")).toBe(before);
  });

  it("is not edited at all when one edit is refused", async () => {
    const before = readFileSync(storyboard("mine"), "utf8");
    const { failed, text } = await edit([{ kind: "set_seconds", step: planned.steps[1]!.id, seconds: 2 }, { kind: "remove_step", step: planned.steps[0]!.id }]);
    expect({ failed, text }).toEqual({ failed: true, text: expect.stringContaining("always stays") });
    expect((await edit([{ kind: "set_animation", step: planned.steps[0]!.id, animation: "core/scan" }])).text).toContain("core/prompt");
    expect(readFileSync(storyboard("mine"), "utf8")).toBe(before);
  });

  it("is never edited over what a person changed meanwhile, nor by two calls at once", async () => {
    byHand((board) => (board.steps[0]!.seconds = 4.44));
    const refused = await edit([{ kind: "set_look", seed: 5 }]);
    expect(refused).toMatchObject({ failed: true, text: expect.stringContaining("version 2 now, not 1") });
    expect(refused.text).toContain("4.44 s");
    const both = await Promise.all([edit([{ kind: "set_look", seed: 5 }], 2), edit([{ kind: "set_look", seed: 6 }], 2)]);
    expect(both.map(({ failed }) => failed).sort()).toEqual([false, true]);
  });

  it("can still be edited after a render in another look", async () => {
    const { board } = await openProject(storyboard("mine"));
    await new Projects(join(root, "home")).save("mine", { ...board, theme: "night" }, "rendered", 1);
    expect(await edit([{ kind: "set_look", seed: 5 }])).toMatchObject({ failed: false, data: { version: 3 } });
  });

  it("needs a new approval when its text changes, but not for its look", async () => {
    await approve((await openProject(storyboard("mine"))).board);
    const look = await edit([{ kind: "set_look", seed: 5 }]);
    expect(look.data.approved).toBe(true);
    const spare = planned.steps.slice(1, -1).find(({ action }) => action === "read" || action === "search" || action === "web")!;
    const less = await edit([{ kind: "remove_step", step: spare.id }], look.data.version);
    expect(less.data).toMatchObject({ approved: false, notes: [expect.stringContaining("approve it again")] });
  });

  it("is edited without giving away what a policy hides", async () => {
    byHand((board) => (board.steps[1]!.id = "heron-step"));
    policy(repo, { policy: "abstract" });
    const { data, text } = await call("get_storyboard", { project: "mine" });
    expect(text).not.toContain("heron");
    const edited = await edit([{ kind: "set_seconds", step: data.steps[1]!.id, seconds: 3 }], data.version);
    expect(edited.text).not.toContain("heron");
    const { board } = await openProject(storyboard("mine"));
    expect(board).toMatchObject({ mode: "public" });
    expect(board.steps[1]).toMatchObject({ id: "heron-step", seconds: 3 });
    expect((await edit([{ kind: "cut_sentences", step: data.steps[0]!.id, sentences: [1] }], edited.data.version)).text).toContain("hidden");
  });
});

it("list_looks names packs, themes, and animations", async () => {
  const { data } = await call<{ packs: { name: string; animations: Record<string, string[]> }[]; themes: string[] }>("list_looks");
  expect(data.packs[0]).toMatchObject({ name: "core", animations: { read: expect.arrayContaining(["core/scan"]) } });
  expect(data.themes).toEqual(expect.arrayContaining(["dawn", "night"]));
});
