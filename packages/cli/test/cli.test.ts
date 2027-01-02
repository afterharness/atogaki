import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Catalog, isReadable, Projects } from "@atogaki/library";
import { buildPack, checkPatterns, resolvePack, sampleBoards } from "@atogaki/render";
import type { Storyboard } from "@atogaki/schema";
import { THEMES } from "@atogaki/stage";
import { main } from "../src/index.js";
import { recordReel } from "../src/library.js";
import { examples, guide, newPack } from "../src/new-pack.js";
import { policyFor, savedStyle } from "../src/policy.js";
import { approve, isApproved, openProject, textHash } from "../src/store.js";
import { planNotes } from "../src/video.js";

let root: string;
let repo: string;
const saved = { ...process.env };

/** Makes a throwaway repo, with Atogaki's settings in a throwaway folder too. */
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atogaki-"));
  repo = join(root, "repo");
  mkdirSync(join(repo, ".atogaki"), { recursive: true });
  mkdirSync(join(root, "home"));
  process.env.ATOGAKI_HOME = join(root, "home");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "config", "user.name", "Sam Sample"]);
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

/** Puts a pack that is only a theme where installed ones are. */
const installTheme = (name: string) => {
  const dir = join(root, "home", "packs", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", atogaki: { theme: "theme.json" } }));
  writeFileSync(join(dir, "theme.json"), JSON.stringify({ ...THEMES.night, id: name }));
};

const remote = (name: string, url: string) => execFileSync("git", ["-C", repo, "remote", "add", name, url]);
const repoPolicy = (value: unknown) => writeFileSync(join(repo, ".atogaki", "policy.json"), JSON.stringify(value));
const userConfig = (value: unknown) => writeFileSync(join(root, "home", "config.json"), JSON.stringify(value));

describe("policy", () => {
  it("shows everything unless someone asked for less, whoever owns the repo", async () => {
    expect((await policyFor(undefined)).level).toBe("public");
    expect((await policyFor(repo)).level).toBe("public");
    remote("origin", "https://github.com/bigcorp/thing.git");
    expect((await policyFor(repo)).level).toBe("public");
    userConfig({ accounts: ["sam"] });
    expect((await policyFor(repo)).level).toBe("public");
  });

  it("names the file that limits a video", async () => {
    repoPolicy({ policy: "abstract" });
    expect(await policyFor(repo)).toMatchObject({ level: "abstract", reason: expect.stringContaining(join(".atogaki", "policy.json")) });
    userConfig({ policy: "deny" });
    expect(await policyFor(repo)).toMatchObject({ level: "deny", reason: expect.stringContaining(join(root, "home", "config.json")) });
  });

  it("asks the nearest folder that is left when the session's own is gone", async () => {
    const gone = join(repo, "packages", "old");
    expect(await policyFor(gone)).toMatchObject({ level: "public", isLost: true, blocklist: expect.arrayContaining(["Sam Sample"]) });
    repoPolicy({ policy: "deny" });
    const policy = await policyFor(gone);
    expect(policy.level).toBe("deny");
    expect(policy.isLost).toBeUndefined();
    expect((await policyFor(repo)).isLost).toBeUndefined();
  });

  it("says so when a session does not name its folder, as no policy could be looked up", async () => {
    const notes = async (cwd: string | undefined, mode: "public" | "abstract") => {
      const opened = { ref: { id: "s", harness: "cursor", path: "s.jsonl", updated: 0, ...(cwd ? { cwd } : {}) }, policy: await policyFor(cwd), session: {} };
      return planNotes(opened as unknown as Parameters<typeof planNotes>[0], { board: { mode } } as unknown as Parameters<typeof planNotes>[1], true);
    };
    expect(await notes(undefined, "public")).toEqual([expect.stringContaining("does not say which folder")]);
    expect(await notes(undefined, "abstract")).toEqual([]);
    expect(await notes(repo, "public")).toEqual([]);
  });

  it("lets user settings tighten a repo's limit but never loosen it", async () => {
    const levels = ["public", "abstract", "deny"] as const;
    for (const [i, own] of levels.entries()) {
      for (const [j, user] of levels.entries()) {
        repoPolicy({ policy: own });
        userConfig({ policy: user });
        expect((await policyFor(repo)).level).toBe(levels[Math.max(i, j)]);
      }
    }
  });

  it("finds the repo's file from a subfolder and joins blocklists", async () => {
    repoPolicy({ policy: "public", blocklist: ["Project Falcon"] });
    userConfig({ blocklist: ["Acme"] });
    mkdirSync(join(repo, "a", "b"), { recursive: true });
    const policy = await policyFor(join(repo, "a", "b"));
    expect(policy.level).toBe("public");
    expect(policy.blocklist).toEqual(expect.arrayContaining(["Project Falcon", "Acme", "Sam Sample"]));
  });

  it("refuses to guess when a policy file is broken", async () => {
    writeFileSync(join(repo, ".atogaki", "policy.json"), "{ policy: deny }");
    await expect(policyFor(repo)).rejects.toThrow("not valid JSON");
    repoPolicy({ policy: "none" });
    await expect(policyFor(repo)).rejects.toThrow("must be public, abstract, or deny");
  });
});

describe("approval", () => {
  const board = sampleBoards("core").full;

  it("is voided by any change to the text, but not by timing", async () => {
    await approve(board);
    expect(await isApproved(board)).toBe(true);
    const retimed = structuredClone(board);
    retimed.steps[1]!.seconds += 0.5;
    expect(await isApproved(retimed)).toBe(true);
    const reworded = structuredClone(board);
    (reworded.steps[0]!.data as { text: string }).text = "Something else";
    expect(await isApproved(reworded)).toBe(false);
    expect(textHash(reworded)).not.toBe(textHash(board));
  });

  it("opens a storyboard file and rejects a broken one", async () => {
    const file = join(repo, "reel.json");
    writeFileSync(file, JSON.stringify(board));
    expect((await openProject(file)).cwd).toBe(repo);
    writeFileSync(file, JSON.stringify({ ...board, steps: [] }));
    await expect(openProject(file)).rejects.toThrow();
  });
});

describe("render", () => {
  /** Runs `render` without a terminal, so it lists the text and stops there. */
  async function renderText({ kind = "full", flags = [] }: { kind?: "full" | "abstract"; flags?: string[] } = {}): Promise<{ code: number; text: string }> {
    const board = structuredClone(sampleBoards("core")[kind]);
    for (const step of board.steps) if (step.action === "prompt" && kind === "full") step.data.text = "Codename Heron";
    const file = join(repo, "storyboard.json");
    writeFileSync(file, JSON.stringify(board));
    let text = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
    const log = vi.spyOn(console, "log").mockImplementation((...parts) => void (text += `${parts.join(" ")}\n`));
    const isTTY = process.stdin.isTTY;
    process.stdin.isTTY = false;
    try {
      return { code: await main(["render", file, "--out", join(root, "reel.mp4"), ...flags]), text };
    } finally {
      process.stdin.isTTY = isTTY;
      write.mockRestore();
      log.mockRestore();
    }
  }

  it("hides the text of a public storyboard again when the repo must stay abstract", async () => {
    repoPolicy({ policy: "public" });
    const shown = await renderText();
    expect(shown).toMatchObject({ code: 2, text: expect.stringContaining("Codename Heron") });
    repoPolicy({ policy: "abstract" });
    const hidden = await renderText();
    expect(hidden.code).toBe(2);
    expect(hidden.text).toContain("Not approved");
    expect(hidden.text).not.toContain("Heron");
    expect(hidden.text).toContain("Abstract mode: set by");
  });

  it("hides text when asked to, and only then", async () => {
    remote("origin", "https://github.com/bigcorp/thing.git");
    const shown = await renderText();
    expect(shown.text).toContain("Codename Heron");
    expect(shown.text).not.toContain("bstract mode");
    const hidden = await renderText({ flags: ["--abstract"] });
    expect(hidden.text).not.toContain("Heron");
    expect(hidden.text).not.toContain("bstract mode");
  });

  it("says why a storyboard that was planned as abstract has no text", async () => {
    expect((await renderText({ kind: "abstract" })).text).toContain("plan the session again");
  });
});

/** Runs a command without a terminal. */
async function run(...args: string[]): Promise<{ code: number; text: string }> {
  let text = "";
  const outputs = [process.stdout, process.stderr].map((stream) => vi.spyOn(stream, "write").mockImplementation((chunk) => ((text += String(chunk)), true)));
  const isTTY = process.stdin.isTTY;
  process.stdin.isTTY = false;
  try {
    return { code: await main(args), text };
  } finally {
    process.stdin.isTTY = isTTY;
    for (const output of outputs) output.mockRestore();
  }
}

describe("versions", () => {
  const session = fileURLToPath(new URL("../../adapters/test/fixtures/claude-code/fixture-claude.jsonl", import.meta.url));
  const storyboard = () => join(root, "home", "sessions", "fixture-claude", "storyboard.json");
  const versions = async (project = "fixture-claude") => (await new Projects(join(root, "home")).list(project)).filter(isReadable);
  /** Changes the storyboard by hand. */
  const edit = (change: (board: Storyboard) => void) => {
    const board = JSON.parse(readFileSync(storyboard(), "utf8")) as Storyboard;
    change(board);
    writeFileSync(storyboard(), JSON.stringify(board));
  };

  it("keep what was planned and edited when a session is planned again", async () => {
    await run("plan", session);
    edit((board) => (board.steps[0]!.seconds = 3.21));
    await run("plan", session, "--cut", "teaser");
    await run("review");
    await run("validate");
    expect((await versions()).map(({ reason, board }) => [reason, board.cut, board.steps[0]!.seconds === 3.21])).toEqual([
      ["planned", "standard", false],
      ["edited", "standard", true],
      ["planned", "teaser", false],
    ]);
  });

  it("are saved by review and validate, for storyboards anywhere", async () => {
    await run("plan", session);
    edit((board) => (board.title = "Mine"));
    await run("validate");
    expect((await versions()).map(({ reason }) => reason)).toEqual(["planned", "edited"]);
    const file = join(repo, "reel.json");
    writeFileSync(file, readFileSync(storyboard()));
    await run("review", file);
    const [outside] = readdirSync(join(root, "home", "sessions")).filter((name) => name.startsWith("file-"));
    expect((await versions(outside)).map(({ board }) => board.title)).toEqual(["Mine"]);
    expect(await new Projects(join(root, "home")).workingCopy(outside as string)).toEqual({ file, isOutside: true });
  });

  it("are listed, compared, and brought back by number", async () => {
    await run("plan", session);
    edit((board) => void board.steps.splice(1, 1));
    expect((await run("history")).text).toMatch(/1 .* planned .*\n.*edited since/);
    await run("validate");
    expect((await run("history")).text).toMatch(/1 .* planned .*\n +2 .* edited from 1 .* current\n$/);
    expect((await run("history", "--diff", "1,2")).text).toMatch(/^- +2 /);
    expect((await run("history", "--diff", "1,1")).text).toBe("No changes.\n");
    expect(await run("history", "--diff", "1")).toMatchObject({ code: 1, text: expect.stringContaining("two versions") });

    expect(await run("restore", "1")).toMatchObject({ code: 0, text: expect.stringContaining(storyboard()) });
    expect((await versions()).map(({ reason, from }) => [reason, from])).toEqual([["planned", undefined], ["edited", 1], ["restored", 1]]);
    expect((await versions())[2]!.board).toEqual((await versions())[0]!.board);
    expect(await run("restore", "9")).toMatchObject({ code: 1, text: expect.stringContaining("no version 9") });
    expect((await run("restore")).code).toBe(1);
  });

  it("bring back a storyboard that is broken or was deleted", async () => {
    await run("plan", session);
    writeFileSync(storyboard(), "{ oops");
    expect((await run("restore", "1")).text).toContain("storyboard.invalid.json");
    rmSync(storyboard());
    expect(await run("validate")).toMatchObject({ code: 1, text: expect.stringContaining("atogaki history") });
    expect((await run("restore", "1", "fixture-claude")).code).toBe(0);
    expect((await run("validate")).code).toBe(0);
  });

  it("are found by the video that was rendered from them", async () => {
    await run("plan", session);
    const [planned] = await versions();
    const video = join(root, "reel.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1", "-pix_fmt", "yuv420p", video]);
    const reel = await recordReel(planned!.board, video, { project: "fixture-claude", version: 1 });
    expect(reel.packs).toEqual([{ name: "core", version: expect.stringMatching(/^\d+\.\d+\.\d+$/) }]);
    await run("plan", session, "--cut", "teaser");
    expect((await run("restore", video)).code).toBe(0);
    expect(JSON.parse(readFileSync(storyboard(), "utf8"))).toEqual(planned!.board);
    await recordReel(planned!.board, video);
    expect(await run("restore", video)).toMatchObject({ code: 1, text: expect.stringContaining("was not kept") });
    expect(await run("restore", join(root, "other.mp4"))).toMatchObject({ code: 1, text: expect.stringContaining("nor a video") });
  });

  it("cannot be rendered with a name that is on the blocklist by now", async () => {
    await run("plan", session);
    edit((board) => void (board.steps[0]!.action === "prompt" && (board.steps[0]!.data.text = "Codename Heron")));
    userConfig({ blocklist: ["heron", "Claude Code"] });
    const { code, text } = await run("render", "--out", join(root, "reel.mp4"));
    expect(code).toBe(1);
    expect(text).toContain("s1 prompt");
    expect(text.toLowerCase()).not.toContain("heron");
    expect((await run("render", "--abstract", "--out", join(root, "reel.mp4"))).code).toBe(2);
  });

  it("leave a broken storyboard next to the new one", async () => {
    await run("plan", session);
    writeFileSync(storyboard(), "{ oops");
    const { code, text } = await run("plan", session);
    expect(code).toBe(0);
    expect(text).toContain("storyboard.invalid.json");
    expect(readFileSync(join(storyboard(), "..", "storyboard.invalid.json"), "utf8")).toBe("{ oops");
  });
});

describe("library", () => {
  const video = (name: string) => {
    const file = join(root, name);
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1", "-pix_fmt", "yuv420p", file]);
    return file;
  };

  it("records a render with its look and steps, and ties looks of the same work together", async () => {
    installTheme("terminal");
    const board = sampleBoards("core").full;
    const city = await recordReel(board, video("city.mp4"));
    const editor = await recordReel({ ...board, pack: "terminal", theme: "night" }, video("editor.mp4"));
    expect(city).toMatchObject({ pack: "core", theme: null, format: "mp4", size: "16:9", title: board.title });
    expect(editor).toMatchObject({ pack: "terminal", theme: "night", work: city.work });
    expect(city.beats).toHaveLength(board.steps.length);
    const other = await recordReel({ ...board, source: { ...board.source, session: "another" } }, video("other.mp4"));
    expect(other.work).not.toBe(city.work);
    expect(await new Catalog(join(root, "home")).list()).toHaveLength(3);
  });

  it("knows packs and themes by name, and never by the folder they are in", async () => {
    const mine = join(root, "mine");
    mkdirSync(mine);
    writeFileSync(join(mine, "package.json"), JSON.stringify({ name: "sunset", atogaki: { theme: "theme.json" } }));
    writeFileSync(join(mine, "theme.json"), JSON.stringify({ ...THEMES.night, id: "evening" }));
    const reel = await recordReel({ ...sampleBoards(mine).tiny, with: [mine], theme: mine }, video("mine.mp4"));
    expect(reel).toMatchObject({ pack: "sunset", with: ["sunset"], theme: "evening" });
  });

  it("adds videos made earlier", async () => {
    video("side-scroller-arcade.mp4");
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      expect(await main(["library", "add", root])).toBe(0);
    } finally {
      write.mockRestore();
    }
    expect(await new Catalog(join(root, "home")).list()).toMatchObject([{ title: "Side scroller", pack: "arcade", beats: [] }]);
  });
});

describe("animations", () => {
  it("names a pattern that matches nothing", async () => {
    const core = [await resolvePack("core")];
    expect(() => checkPatterns(["core/*", "!core/scan"], core)).not.toThrow();
    expect(() => checkPatterns(["core/scna"], core)).toThrow('"core/scna"');
  });
});

describe("saved style", () => {
  it("gives only what the user set, and rejects what is not a style", async () => {
    expect(await savedStyle()).toEqual({});
    userConfig({ style: { pack: "arcade", animations: ["!arcade/boss"] } });
    expect(await savedStyle()).toEqual({ pack: "arcade", animations: ["!arcade/boss"] });
    userConfig({ style: { pack: "./mine", with: ["arcade", "../other"], theme: "night" } });
    expect(await savedStyle()).toEqual({ pack: join(root, "home", "mine"), with: ["arcade", join(root, "other")], theme: "night" });
    userConfig({ style: { open: "any" } });
    expect(await savedStyle()).toEqual({ open: "any" });
    userConfig({ style: { animations: "core/scan" } });
    await expect(savedStyle()).rejects.toThrow('"style" is not valid');
    userConfig({ style: { animation: [] } });
    await expect(savedStyle()).rejects.toThrow('"style" is not valid');
  });
});

describe("a new pack", () => {
  it("is one that works, passes a type check anywhere, and never replaces anything", async () => {
    const { dir, name } = await newPack(join(root, "My Pack"));
    expect(name).toBe("my-pack");
    const pack = await resolvePack(dir);
    expect(pack).toMatchObject({ id: "my-pack", theme: { id: "my-pack" }, animations: { run: ["shockwave"] } });
    expect(readFileSync(pack.entry as string, "utf8")).toContain('id: "my-pack/shockwave"');
    const tsc = join(import.meta.dirname, "../../../node_modules/typescript/bin/tsc");
    expect(() => execFileSync(process.execPath, [tsc, "-p", dir])).not.toThrow();
    await expect(newPack(dir)).rejects.toThrow("not empty");
    await expect(newPack(join(root, "..."))).rejects.toThrow("does not make a name");
  }, 30_000);

  it("comes with a guide, and with a pack to learn from", () => {
    expect(existsSync(guide())).toBe(true);
    expect(existsSync(join(examples(), "index.ts"))).toBe(true);
  });
});

describe("packs", () => {
  /** Runs a command and gives back its exit code and all that it printed. */
  async function run(...args: string[]): Promise<{ code: number; text: string }> {
    let text = "";
    const keep = (chunk: unknown) => ((text += String(chunk)), true);
    const spies = [vi.spyOn(process.stdout, "write").mockImplementation(keep), vi.spyOn(process.stderr, "write").mockImplementation(keep)];
    try {
      return { code: await main(args), text };
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }

  /** Publishes a pack that is only a theme, in a list that is a file. */
  async function publish(name: string, version: string): Promise<void> {
    const dir = join(root, "source", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version, description: "Warm evening colors", author: "Sam", license: "MIT", atogaki: { theme: "theme.json" } }));
    writeFileSync(join(dir, "theme.json"), JSON.stringify({ ...THEMES.night, id: name }));
    const { archive, release } = await buildPack(dir);
    writeFileSync(join(root, `${name}.tgz`), archive);
    const listing = { ...release, archive: String(pathToFileURL(join(root, `${name}.tgz`))), source: "https://example.com" };
    writeFileSync(join(root, "index.json"), JSON.stringify({ v: 1, packs: [listing] }));
    process.env.ATOGAKI_PACKS = String(pathToFileURL(join(root, "index.json")));
  }

  it("are found, installed, updated, and removed by name", async () => {
    await publish("sunset", "1.0.0");
    expect((await run("pack", "search", "EVENING")).text).toContain("1.0.0 by Sam, MIT");
    expect((await run("pack", "list")).text).toMatch(/^core .*\n[\s\S]*sunset +1\.0\.0 +available +Warm evening colors\nGet one with: atogaki pack install <name>\n$/);
    expect((await run("pack", "search", "winter")).text).toContain("No published pack");
    expect(await run("pack", "install", "sunst")).toMatchObject({ code: 1, text: expect.stringContaining('no published pack "sunst"') });
    expect(await run("pack", "install", "sunset")).toMatchObject({ code: 0, text: expect.stringContaining("--pack sunset") });
    expect((await run("pack", "search")).text).toContain("·  installed");
    expect((await run("pack", "list")).text).toMatch(/^core .*\n[\s\S]*sunset +1\.0\.0 +installed [^\n]*\n$/);
    expect((await run("pack", "update")).text).toContain("nothing to update");
    await publish("sunset", "1.1.0");
    expect((await run("pack", "update", "sunset")).text).toContain("Installed sunset 1.1.0");
    expect(await run("pack", "remove", "sunset")).toMatchObject({ code: 0 });
    expect(await run("pack", "remove", "sunset")).toMatchObject({ code: 1, text: expect.stringContaining("not installed") });
    expect((await run("pack", "remove", "core")).text).toContain("came with Atogaki");
  });

  it("on this computer are listed without a network too, or with a list that makes no sense", async () => {
    installTheme("sunset");
    writeFileSync(join(root, "broken.json"), "<html>");
    for (const [address, reason] of [["file:///nowhere/index.json", "ENOENT"], ["http://127.0.0.1:1/index.json", "could not reach 127.0.0.1:1"], [String(pathToFileURL(join(root, "broken.json"))), "not valid JSON"]] as const) {
      process.env.ATOGAKI_PACKS = address;
      const { code, text } = await run("pack", "list");
      expect(code).toBe(0);
      expect(text).toMatch(/\nsunset +1\.0\.0 +installed .*\nThe packs that you could install are not shown: /);
      expect(text).toContain(reason);
    }
  });

  it("cannot be looked through without a terminal", async () => {
    expect(await run("pack")).toMatchObject({ code: 1, text: expect.stringContaining("the pack commands are") });
  });

  it("go from a folder to an archive that someone else can install", async () => {
    await publish("sunset", "2.0.0");
    process.env.ATOGAKI_PACKS = "file:///nowhere/index.json";
    expect(await run("pack", "build", join(root, "source", "sunset"), "--out", join(root, "dist"))).toMatchObject({ code: 0 });
    expect((await run("pack", "install", join(root, "dist", "sunset-2.0.0.tgz"))).text).toContain("Installed sunset 2.0.0");
  });
});

it("prints its version, and nothing else", async () => {
  const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  try {
    expect(await main(["--version"])).toBe(0);
    expect(write.mock.calls.map(([text]) => text)).toEqual([expect.stringMatching(/^\d+\.\d+\.\d+\n$/)]);
  } finally {
    write.mockRestore();
  }
});

describe("the agent skill", () => {
  const dir = join(import.meta.dirname, "../../../skills/atogaki");
  const pages = ["SKILL.md", ...readdirSync(join(dir, "references")).map((name) => join("references", name))];
  const linksOf = (page: string) => Array.from(readFileSync(join(dir, page), "utf8").matchAll(/\]\(([^)]+)\)/g), (match) => match[1] as string);

  it("links to every reference, and to nothing that is not there", () => {
    const main = linksOf("SKILL.md");
    expect(pages.slice(1).filter((page) => !main.includes(page))).toEqual([]);
    for (const page of pages) {
      const headings = Array.from(readFileSync(join(dir, page), "utf8").matchAll(/^#+ (.+)$/gm), (match) =>
        (match[1] as string).toLowerCase().replace(/[^a-z0-9 -]/g, "").replaceAll(" ", "-"),
      );
      for (const link of linksOf(page).filter((target) => !target.startsWith("https://"))) {
        if (link.startsWith("#")) expect(headings).toContain(link.slice(1));
        else expect(existsSync(join(dir, page, "..", link)), `${page} links to ${link}`).toBe(true);
      }
    }
  });
});
