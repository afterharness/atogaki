import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as sdk from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { isReadable, Projects } from "@atogaki/library";
import type { Storyboard } from "@atogaki/schema";
import { createServer, Session } from "../src/mcp/server.js";
import type { BoardView } from "../src/mcp/view.js";
import { approve, openProject, textHash } from "../src/store.js";
import { Desk } from "./desk.js";

let desk: Desk;
let root: string;
let repo: string;

const call = <T = BoardView>(name: string, args?: Record<string, unknown>) => desk.call<T>(name, args);
const policy = (folder: string, value: unknown) => desk.policy(folder, value);
const storyboard = (project: string) => desk.storyboard(project);
const versions = async (project: string) => (await new Projects(join(root, "home")).list(project)).filter(isReadable);

beforeEach(async () => {
  desk = new Desk();
  ({ root, repo } = desk);
  await desk.connect();
});

afterEach(() => desk.close());

describe("the server", () => {
  it.each(["legacy", "modern"] as const)("offers its tools to %s clients, with the rules", async (era) => {
    await desk.connect(era);
    const { tools } = await desk.client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual(["edit_storyboard", "get_storyboard", "list_looks", "list_sessions", "plan_video", "preview_frames", "render_status", "render_video", "request_approval", "stop_render"]);
    expect(tools.filter(({ annotations }) => annotations?.readOnlyHint).map(({ name }) => name).sort()).toEqual(["get_storyboard", "list_looks", "list_sessions", "preview_frames", "render_status"]);
    expect(desk.client.getInstructions()).toContain("Approval is theirs alone");
    expect((await call("plan_video", { session: "latest" })).data).toMatchObject({ project: "mine", version: 1, approved: false });
  });

  it("has no tool that takes or gives an approval code", async () => {
    const { tools } = await desk.client.listTools();
    for (const { inputSchema } of tools) expect(Object.keys(inputSchema.properties ?? {}).filter((name) => /approv|code/i.test(name))).toEqual([]);
    const { data, text } = await call("plan_video", { session: "latest" });
    expect(JSON.stringify(data) + text).not.toContain(textHash((await openProject(storyboard("mine"))).board));
  });

  it("writes nothing but messages to its output", async () => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const direct = vi.spyOn(process.stdout, "write");
    let written = "";
    output.on("data", (chunk: Buffer) => (written += chunk));
    const served = serveStdio(() => createServer(sdk, { version: "1.2.3", folder: repo, session: new Session() }), { transport: new StdioServerTransport(input, output) });
    const send = (message: object) => input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    send({ id: 0, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    send({ method: "notifications/initialized" });
    const calls: [string, object][] = [
      ["list_sessions", {}], ["list_looks", {}], ["plan_video", { session: "latest" }], ["get_storyboard", { project: "mine", detail: "text" }],
      ["edit_storyboard", { project: "mine", base_version: 1, edits: [{ kind: "set_seconds", step: "s1", seconds: 2 }] }], ["request_approval", { project: "mine", version: 2 }], ["get_storyboard", { project: "nothing" }],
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
    desk.saveSession("below", join(repo, "packages", "api"), "Below");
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

  it("opens cold only when asked to, which needs no new approval", async () => {
    expect(planned.look.open).toBe("none");
    await approve((await openProject(storyboard("mine"))).board);
    const { data, text } = await edit([{ kind: "set_look", open: "core/skyline" }]);
    expect(data).toMatchObject({ approved: true, look: { open: "core/skyline" }, open: { seconds: 1.3 } });
    expect(data.seconds).toBeCloseTo(planned.seconds + 1.3);
    expect(text).toContain("plays core/skyline");
    expect((await edit([{ kind: "set_look", open: "core/nothing" }], 2)).text).toContain("core/power-cut");
    expect((await edit([{ kind: "set_look", open: "none" }], 2)).data).toMatchObject({ look: { open: "none" }, seconds: planned.seconds });
    expect((await call("plan_video", { session: "latest", look: { open: "any" } })).data.look.open).toBe("any");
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
    const edited = await edit([{ kind: "set_seconds", step: data.steps[1]!.id, seconds: 3 }, { kind: "set_look", open: "any" }], data.version);
    expect(edited.text).not.toContain("heron");
    const { board } = await openProject(storyboard("mine"));
    expect(board).toMatchObject({ mode: "public" });
    expect(board.steps[1]).toMatchObject({ id: "heron-step", seconds: 3 });
    expect(board.steps.map(({ id }) => id)).toContain(board.open?.step);
    expect((await edit([{ kind: "cut_sentences", step: data.steps[0]!.id, sentences: [1] }], edited.data.version)).text).toContain("hidden");
  });
});

it("list_looks names packs, themes, and animations", async () => {
  const { data } = await call<{ packs: { name: string; animations: Record<string, string[]> }[]; themes: string[] }>("list_looks");
  expect(data.packs[0]).toMatchObject({ name: "core", animations: { read: expect.arrayContaining(["core/scan"]) }, openings: { "core/skyline": expect.any(String) } });
  expect(data.themes).toEqual(expect.arrayContaining(["dawn", "night"]));
});
