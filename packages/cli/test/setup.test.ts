import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseStoryboard } from "@atogaki/schema";
import { buildPack, render } from "@atogaki/render";
import { THEMES } from "@atogaki/stage";
import { main } from "../src/index.js";
import { destination, findPacks, findTheme, planOf, rowsOf, styleOf, type Answers, type Choices, type Row } from "../src/setup.js";
import { styled } from "../src/ui/index.js";
import { answers, choices, session } from "./setup.js";

/** Everything up to the renderer is real, but the renderer itself takes a browser and minutes. */
vi.mock("@atogaki/render", async (original) => ({ ...(await original<typeof import("@atogaki/render")>()), render: vi.fn(async () => "") }));

let root: string;
const saved = { ...process.env };

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "atogaki-setup-")));
  mkdirSync(join(root, "home"));
  process.env.ATOGAKI_HOME = join(root, "home");
});

afterEach(() => {
  process.env = { ...saved };
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

/** Writes a pack that is only a theme, whose id is not the name of the pack. */
function themePack(dir: string, name: string, id: string, more: object = {}): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", ...more, atogaki: { theme: "theme.json" } }));
  writeFileSync(join(dir, "theme.json"), JSON.stringify({ ...THEMES.night, id }));
  return dir;
}

const rowOf = <K extends Row["kind"]>(row: Row | undefined, kind: K) => {
  if (row?.kind !== kind) throw new Error(`expected a ${kind}`);
  return row as Row & { kind: K };
};

describe("the questions", () => {
  it("leave out what makes no difference", async () => {
    const ids = async (more: Partial<Answers>, choice: Partial<Choices> = {}) => rowsOf(answers(more), await choices(choice)).map(({ id }) => id);
    const all = await ids({});
    expect(all).toEqual(["abstract", "sha", "cut", "title", "pack", "theme", "with", "animations", "open", "seed", "size", "format", "fps", "mute", "draft", "docker", "file"]);
    expect(await ids({ format: "gif" })).toEqual(all.filter((id) => id !== "mute"));
    expect(await ids({ abstract: true })).toEqual(all.filter((id) => id !== "title"));
    expect(await ids({}, { works: (await choices()).works.slice(0, 1) })).toEqual(all.filter((id) => id !== "sha"));
  });

  it("plan a session again only for another length, or with its text hidden", async () => {
    let plans = 0;
    const work = { name: "s", get session() { return plans++, session; } };
    const all = await choices({ works: [work] });
    const after = (more: Partial<Answers>) => {
      rowsOf(answers(more), all);
      return plans;
    };
    const once = after({});
    expect([after({ title: "My film" }), after({ seed: "7" }), after({ size: "1:1", file: "a.mp4" })]).toEqual([once, once, once]);
    expect(after({ cut: "teaser" })).toBe(2 * once);
    expect(after({ abstract: true })).toBe(3 * once);
    expect(after({ cut: "teaser", title: "My film" })).toBe(3 * once);
  });

  it("cannot show the text where a policy hides it, and tell which one does", async () => {
    const policy = { level: "abstract" as const, reason: "set by /work/policy.json", blocklist: [] };
    const row = rowOf(rowsOf(answers(), await choices({ policy }))[0], "choice");
    expect(row.options).toEqual([{ label: "abstract", help: expect.stringContaining("/work/policy.json"), change: {} }]);
  });

  it("keep an answer from the command line that is not among the usual ones", async () => {
    const rows = rowsOf(answers({ fps: 24, theme: "/my/colors.json" }), await choices());
    for (const [id, label] of [["fps", "24"], ["theme", "colors.json"]]) {
      const row = rowOf(rows.find((item) => item.id === id), "choice");
      expect(row.options[row.at]?.label).toBe(label);
    }
  });

  it("have the ending of the file and the format agree", async () => {
    const all = await choices();
    const file = (now: Answers) => rowOf(rowsOf(now, all).at(-1), "text");
    const format = (now: Answers) => rowOf(rowsOf(now, all).find(({ id }) => id === "format"), "choice");
    expect(file(answers({ fps: 60 })).change("a.gif")).toEqual({ file: "a.gif", format: "gif", fps: null });
    expect(file(answers()).change("a.mo")).toEqual({ file: "a.mo" });
    expect(format(answers({ file: "a.mp4" })).options[1]?.change).toEqual({ format: "gif", file: "a.gif", fps: null });
  });
});

describe("animations", () => {
  const items = async (now: Answers) => rowOf(rowsOf(now, await choices()).find(({ id }) => id === "animations"), "list").items;
  const isOn = async (now: Answers, id: string) => (await items(now)).find((item) => item.id === id)?.on;
  const turn = async (now: Answers, id: string) => ({ ...now, ...(await items(now)).find((item) => item.id === id)?.change });

  it("are turned off and on again without a trace", async () => {
    const off = await turn(answers(), "core/scan");
    expect(off.animations).toEqual(["!core/scan"]);
    expect(await isOn(off, "core/scan")).toBe(false);
    expect((await turn(off, "core/scan")).animations).toEqual([]);
  });

  it("change one at a time, also where a pattern decides about several", async () => {
    for (const patterns of [["core/scan"], ["!core/*"]]) {
      const before = answers({ animations: patterns });
      expect(await isOn(before, "core/pages")).toBe(false);
      const after = await turn(before, "core/pages");
      const [old, now] = [await items(before), await items(after)];
      expect(now.filter((item, index) => item.on !== old[index]?.on).map(({ id }) => id)).toEqual(["core/pages"]);
    }
  });

  it("of packs that are not in use any more are not in the storyboard", async () => {
    const all = await choices();
    const now = answers({ pack: "arcade", joining: ["arcade", "blueprint"], animations: ["!arcade/boss", "!blueprint/plot", "!terminal/zen", "core/scan"] });
    expect(styleOf(now, all)).toEqual({ pack: "arcade", with: ["blueprint"], animations: ["!arcade/boss", "!blueprint/plot", "core/scan"], theme: undefined });
    expect(styleOf({ ...now, pack: "core", joining: [] }, all)).toEqual({ pack: "core", with: undefined, animations: ["core/scan"], theme: undefined });
  });
});

describe("the cold open", () => {
  const row = async (now: Answers, more: Partial<Choices> = {}) => rowOf(rowsOf(now, await choices(more)).find(({ id }) => id === "open"), "choice");
  /** Arcade with an opening of its own, whichever version comes with Atogaki. */
  const packs = async () => (await choices()).packs.map((pack) => (pack.name === "arcade" ? { ...pack, ref: { ...pack.ref, openings: { boss: "The boss is here" } } } : { ...pack, ref: { ...pack.ref, openings: pack.name === "core" ? pack.ref.openings : {} } }));

  it("is off unless someone asks for one of those that the packs have", async () => {
    const { options, at } = await row(answers());
    expect([options[at]?.label, options[1]?.label]).toEqual(["off", "any"]);
    expect(options.slice(2).map(({ label }) => label)).toEqual(["core/power-cut", "core/searchlights", "core/skyline"]);
    expect(options[2]).toMatchObject({ help: "The power fails, and one building keeps its light.", change: { open: "core/power-cut" } });
  });

  it("is one of the pack in use, or of the city for a pack without any", async () => {
    const shelf = { packs: await packs() };
    const labels = async (pack: string, open = "none") => (await row(answers({ pack, open }), shelf)).options.slice(2).map(({ label }) => label);
    expect(await labels("arcade")).toEqual(["arcade/boss"]);
    expect(await labels("arcade", "core/skyline")).toEqual(["arcade/boss", "core/skyline"]);
    expect(await labels("blueprint")).toEqual(["core/power-cut", "core/searchlights", "core/skyline"]);
  });

  it("becomes any other when its pack is no longer in use", async () => {
    const all = await choices({ packs: await packs() });
    expect(planOf(answers({ pack: "arcade", open: "arcade/boss" }), all)).toMatchObject({ open: "arcade/boss" });
    expect(planOf(answers({ pack: "core", open: "arcade/boss" }), all)).toMatchObject({ open: "any" });
  });
});

describe("packs and themes", () => {
  it("come from the computer and the style, and a broken pack is only in the way of who asked for it", async () => {
    const mine = themePack(join(root, "mine"), "sunset", "evening");
    mkdirSync(join(root, "home", "packs", "bad"), { recursive: true });
    writeFileSync(join(root, "home", "packs", "bad", "package.json"), JSON.stringify({ name: "bad", version: "1.0.0", atogaki: { theme: "none.json" } }));
    const { packs, broken } = await findPacks({ pack: mine });
    expect(packs.map(({ ref }) => ref.id)).toEqual(["core", "arcade", "blueprint", "terminal", "sunset"]);
    expect(broken).toMatchObject([{ name: "bad", reason: expect.stringContaining("none.json") }]);
    await expect(findPacks({ pack: "bad" })).rejects.toThrow("none.json");
    await expect(findPacks({ with: ["nowhere"] })).rejects.toThrow("nowhere");
  });

  it("names a theme by its pack, so that it still works in another world", async () => {
    const mine = themePack(join(root, "mine"), "sunset", "evening");
    const { packs } = await findPacks({ pack: mine });
    expect(await findTheme("evening", mine, [], packs)).toBe(mine);
    expect(await findTheme("night", "core", [], packs)).toBe("night");
    expect(await findTheme(undefined, "core", [], packs)).toBeNull();
    await expect(findTheme("evening", "core", [], packs)).rejects.toThrow('unknown theme "evening"');
  });
});

it("puts the file where the person means it to go", () => {
  const to = (file: string, more: Partial<Answers> = {}) => destination(answers({ file, ...more }), "My title");
  expect(to("")).toBe(resolve("my-title.mp4"));
  expect(to("", { size: "1:1", format: "gif" })).toBe(resolve("my-title-1x1.gif"));
  expect(to("reel")).toBe(resolve("reel.mp4"));
  expect(to(" reel.mp4 ")).toBe(resolve("reel.mp4"));
  expect(to("~/Movies/")).toBe(join(homedir(), "Movies", "my-title.mp4"));
  expect(to("/tmp/v1.2")).toBe("/tmp/v1.2.mp4");
});

describe("atogaki on its own", () => {
  /** A saved session of a repo in the scratch folder, which made one commit in it. */
  function work(): string {
    const repo = join(root, "repo");
    const projects = join(root, "claude", "projects", "repo");
    mkdirSync(repo);
    mkdirSync(projects, { recursive: true });
    const git = (at: string, ...args: string[]) =>
      execFileSync("git", ["-C", repo, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", "-c", "commit.gpgsign=false", ...args], { env: { ...saved, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at } });
    git("", "init", "-q");
    git("2026-03-01T10:00:00Z", "commit", "-q", "--allow-empty", "-m", "feat: long before");
    git("2026-03-02T10:52:00Z", "commit", "-q", "--allow-empty", "-m", "feat: limit requests");
    git("2030-01-01T10:00:00Z", "commit", "-q", "--allow-empty", "-m", "feat: long after");
    const file = join(import.meta.dirname, "../../adapters/test/fixtures/claude-code/fixture-claude.jsonl");
    writeFileSync(join(projects, "fixture-claude.jsonl"), readFileSync(file, "utf8").replaceAll("/Users/sam/code/api", repo).replaceAll("2026-03-02T10:0", "2026-03-02T10:5"));
    Object.assign(process.env, { CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: root, XDG_DATA_HOME: root, PI_CODING_AGENT_DIR: root, CI: "" });
    return repo;
  }

  /** Runs it in a terminal, where the form is answered by a function, and the approval is refused unless said otherwise. */
  async function run(args: string[], setup: (choices: Choices, start: Answers) => Answers | null, approval = false) {
    let text = "";
    const keep = (chunk: unknown) => ((text += String(chunk)), true);
    vi.spyOn(process.stdout, "write").mockImplementation(keep);
    vi.spyOn(process.stderr, "write").mockImplementation(keep);
    const choose = vi.spyOn(styled, "choose").mockImplementation(async (sessions) => sessions[0]!);
    const asked = vi.spyOn(styled, "setup").mockImplementation(async (_session, all, start) => setup(all, start));
    const confirm = vi.spyOn(styled, "confirm").mockResolvedValue(approval);
    // Ink takes over the console for it, which is not a real one in a test.
    vi.spyOn(styled, "progress").mockImplementation((work) => work(() => {}));
    const wait = vi.spyOn(styled, "wait").mockImplementation((_text, work) => work());
    const [input, output] = [process.stdin.isTTY, process.stdout.isTTY];
    process.stdin.isTTY = process.stdout.isTTY = true;
    try {
      const code = await main(args);
      return { code, text: stripVTControlCharacters(text), choose, asked, confirm, wait };
    } finally {
      process.stdin.isTTY = input;
      process.stdout.isTTY = output;
    }
  }

  const planned = () => parseStoryboard(readFileSync(join(readFileSync(join(root, "home", "current"), "utf8"), "storyboard.json"), "utf8"));

  it("asks with the options and the saved style filled in, and plans what was answered", async () => {
    work();
    writeFileSync(join(root, "home", "config.json"), JSON.stringify({ style: { pack: "terminal", theme: "night", with: ["arcade"] } }));
    let first: Answers | undefined;
    const { code, confirm, wait } = await run(["--pack", "blueprint", "--open", "any", "--size", "1:1", "--out", "a.gif"], (_choices, start) => {
      first = start;
      return { ...start, pack: "core", theme: null, joining: [], cut: "teaser", title: "My film", seed: "7" };
    });
    expect(first).toEqual(answers({ pack: "blueprint", theme: "night", joining: ["arcade"], open: "any", size: "1:1", format: "gif", file: "a.gif" }));
    expect(code).toBe(2);
    expect(confirm).toHaveBeenCalledOnce();
    expect(wait.mock.calls.map(([text]) => text)).toEqual(["Reading the session…"]);
    const board = planned();
    expect(board).toMatchObject({ pack: "core", cut: "teaser", title: "My film", seed: 7, mode: "public", open: { seconds: 1.3, step: expect.any(String) } });
    expect([board.theme, board.with]).toEqual([undefined, undefined]);
  });

  it("lets packs be installed before a session is chosen, and offers them right away", async () => {
    work();
    const { archive, release } = await buildPack(themePack(join(root, "source"), "sunset", "evening", { description: "Warm", author: "Sam", license: "MIT" }));
    writeFileSync(join(root, "sunset.tgz"), archive);
    writeFileSync(join(root, "index.json"), JSON.stringify({ v: 1, packs: [{ ...release, archive: String(pathToFileURL(join(root, "sunset.tgz"))), source: "https://example.com" }] }));
    process.env.ATOGAKI_PACKS = String(pathToFileURL(join(root, "index.json")));
    const browse = vi.spyOn(styled, "browse").mockImplementation(async (_local, { published, install }) => void (await install((await published())[0]!)));
    vi.spyOn(styled, "choose").mockResolvedValueOnce("packs");
    let offered: string[] = [];
    const { text } = await run([], ({ packs }, start) => {
      offered = packs.map(({ name }) => name);
      return start;
    });
    expect(browse).toHaveBeenCalledOnce();
    expect(offered).toContain("sunset");
    expect(text).toContain("Installed sunset 1.0.0 by Sam");
  });

  it("offers the commits that the session made, and hides all text when that is the answer", async () => {
    work();
    const offered: (string | undefined)[][] = [];
    const { choose, asked } = await run([], ({ works }, start) => {
      offered.push(works.map(({ commit }) => commit?.subject));
      // The first time, another session is asked for instead.
      return offered.length === 1 ? null : { ...start, abstract: true, sha: works[1]?.commit?.sha ?? null };
    });
    expect(offered[1]).toEqual([undefined, "feat: limit requests"]);
    expect([choose.mock.calls.length, asked.mock.calls.length]).toEqual([2, 2]);
    const text = JSON.stringify(planned());
    expect(planned().mode).toBe("abstract");
    expect(planned().steps[0]).toMatchObject({ action: "prompt", data: { commit: expect.stringMatching(/^█+$/) } });
    expect(text).not.toContain("limit");
  });

  it("renders the way it was answered, and nothing before the text is approved", async () => {
    work();
    const setup = (_choices: Choices, start: Answers): Answers => ({ ...start, title: "My film", size: "1:1", format: "gif", fps: 30, draft: true, docker: true, file: `${root}/out/` });
    vi.mocked(render).mockClear();
    expect((await run([], setup)).code).toBe(2);
    expect(render).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.mocked(render).mockResolvedValue("");
    const { code, text } = await run([], setup, true);
    expect(code).toBe(0);
    const output = join(root, "out", "my-film-1x1.gif");
    expect(render).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ output, format: "gif", fps: 30, quality: "draft", docker: true }));
    expect(text).toContain(output);
  });

  it("finds mistakes in the options, and policies that allow no video, before it asks anything", async () => {
    const repo = work();
    for (const [args, message] of [[["--size", "4:3"], "--size"], [["--out", "a.mov"], "--out must end"], [["--pack", "nowhere"], "nowhere"], [["--theme", "nowhere"], "unknown theme"], [["--animations", "core/scna"], '"core/scna"'], [["--open", "core/skylien"], "core/skyline"]] as [string[], string][]) {
      const { code, text, choose } = await run(args, () => null);
      expect(code).toBe(1);
      expect(text).toContain(message);
      expect(choose).not.toHaveBeenCalled();
    }
    mkdirSync(join(repo, ".atogaki"));
    writeFileSync(join(repo, ".atogaki", "policy.json"), JSON.stringify({ policy: "deny" }));
    const { code, text, asked } = await run([], () => null);
    expect([code, asked.mock.calls.length]).toEqual([1, 0]);
    expect(text).toContain("not allowed");
  });
});

it("plans with only what was answered", async () => {
  const all = await choices();
  expect(planOf(answers(), all)).toEqual({ cut: "standard" });
  expect(planOf(answers({ title: " A ", seed: "0", abstract: true, cut: "deep" }), all)).toEqual({ cut: "deep", title: "A", seed: 0, abstract: true });
});
