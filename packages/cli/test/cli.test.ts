import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Catalog } from "@atogaki/library";
import { checkPatterns, resolvePack, sampleBoards } from "@atogaki/render";
import { THEMES } from "@atogaki/stage";
import { main } from "../src/index.js";
import { recordReel } from "../src/library.js";
import { examples, guide, newPack } from "../src/new-pack.js";
import { parseRemote, policyFor, savedStyle } from "../src/policy.js";
import { approve, isApproved, openProject, textHash } from "../src/store.js";

let root: string;
let repo: string;
const saved = { ...process.env };

/** Makes a throwaway repo, with Atogaki's and gh's settings in throwaway folders too. */
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atogaki-"));
  repo = join(root, "repo");
  mkdirSync(join(repo, ".atogaki"), { recursive: true });
  mkdirSync(join(root, "home"));
  mkdirSync(join(root, "gh"));
  process.env.ATOGAKI_HOME = join(root, "home");
  process.env.GH_CONFIG_DIR = join(root, "gh");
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
  it("is abstract without a repo, a remote, or a policy", async () => {
    expect((await policyFor(undefined)).level).toBe("abstract");
    expect((await policyFor(repo)).level).toBe("abstract");
  });

  it("is public only when every remote is the user's own", async () => {
    userConfig({ accounts: ["sam"] });
    remote("origin", "git@github.com:Sam/thing.git");
    expect((await policyFor(repo)).level).toBe("public");
    remote("upstream", "https://github.com/bigcorp/thing.git");
    expect((await policyFor(repo)).level).toBe("abstract");
  });

  it("knows accounts from the GitHub CLI, per host", async () => {
    writeFileSync(join(root, "gh", "hosts.yml"), "github.com:\n    user: sam\n");
    remote("origin", "https://github.com/sam/thing");
    expect((await policyFor(repo)).level).toBe("public");
    execFileSync("git", ["-C", repo, "remote", "set-url", "origin", "https://git.corp.example/sam/thing"]);
    expect((await policyFor(repo)).level).toBe("abstract");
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

  it("reads host and owner from every remote form", () => {
    for (const url of ["git@github.com:sam/x.git", "https://github.com/sam/x", "ssh://git@github.com:22/sam/x.git", "https://t0k@github.com/Sam/x.git"]) {
      expect(parseRemote(url)).toEqual({ host: "github.com", owner: "sam" });
    }
    expect(parseRemote("/srv/git/x.git")).toBeNull();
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
  async function renderText(): Promise<{ code: number; text: string }> {
    const board = structuredClone(sampleBoards("core").full);
    for (const step of board.steps) if (step.action === "prompt") step.data.text = "Codename Heron";
    const file = join(repo, "storyboard.json");
    writeFileSync(file, JSON.stringify({ ...board, mode: "public" }));
    let text = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
    const log = vi.spyOn(console, "log").mockImplementation((...parts) => void (text += `${parts.join(" ")}\n`));
    const isTTY = process.stdin.isTTY;
    process.stdin.isTTY = false;
    try {
      return { code: await main(["render", file, "--out", join(root, "reel.mp4")]), text };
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
