import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isReadable, Projects } from "@atogaki/library";
import type { Storyboard } from "@atogaki/schema";

let home: string;
let projects: Projects;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "atogaki-projects-"));
  projects = new Projects(home);
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

const board = (text: string, changes: Partial<Storyboard> = {}): Storyboard => ({
  v: 2, title: "A film", source: { harness: "codex" }, mode: "public", score: 10, tier: "spark", cut: "standard", seed: 1, pack: "core",
  steps: [
    { id: "s1", agent: "main", seconds: 1, action: "prompt", data: { text } },
    { id: "s2", agent: "main", seconds: 1, action: "end", data: { ok: true, files: 1, added: 1, removed: 0 } },
  ],
  ...changes,
});

const storyboard = (project = "a") => join(home, "sessions", project, "storyboard.json");
const versionFile = (name: string) => join(home, "sessions", "a", "versions", name);

/** Puts a working copy in place, as an edit by hand does. */
function edit(content: Storyboard | string, project = "a"): void {
  mkdirSync(join(home, "sessions", project), { recursive: true });
  writeFileSync(storyboard(project), typeof content === "string" ? content : JSON.stringify(content));
}

const reasons = async () => (await projects.list("a")).map((version) => (isReadable(version) ? `${version.number} ${version.reason} ${version.from ?? "-"}` : `${version.number} broken`));

describe("versions", () => {
  it("are numbered, and saved once for each state", async () => {
    expect(await projects.list("a")).toEqual([]);
    expect((await projects.save("a", board("one"), "planned")).number).toBe(1);
    expect((await projects.save("a", board("one"), "planned")).number).toBe(1);
    expect((await projects.save("a", board("two"), "edited")).number).toBe(2);
    expect((await projects.read("a", 2)).board).toEqual(board("two"));
    expect(await reasons()).toEqual(["1 planned -", "2 edited 1"]);
  });

  it("do not take the working copy for an edit after a render in another look", async () => {
    await projects.save("a", board("one"), "planned");
    expect((await projects.save("a", board("one", { pack: "arcade" }), "rendered", 1)).number).toBe(2);
    expect((await projects.save("a", board("one"), "edited")).number).toBe(1);
    expect((await projects.save("a", board("one", { pack: "arcade" }), "rendered", 1)).number).toBe(2);
    // An edit starts from the last working copy, and not from what was rendered.
    await projects.save("a", board("two"), "edited");
    expect(await reasons()).toEqual(["1 planned -", "2 rendered 1", "3 edited 1"]);
  });

  it("are all kept when several programs save at once", async () => {
    await Promise.all(Array.from({ length: 12 }, (_, index) => new Projects(home).save("a", board(`text ${index}`), "planned")));
    const all = (await projects.list("a")).filter(isReadable);
    expect(all.map(({ number }) => number)).toEqual(Array.from({ length: 12 }, (_, index) => index + 1));
    expect(new Set(all.map((version) => JSON.stringify(version.board))).size).toBe(12);
    expect(readdirSync(join(home, "sessions", "a", "versions")).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("stay readable next to a broken one, whose number is not used again", async () => {
    await projects.save("a", board("one"), "planned");
    writeFileSync(versionFile("0002.json"), "{");
    writeFileSync(versionFile("notes.txt"), "not a version");
    expect(await reasons()).toEqual(["1 planned -", "2 broken"]);
    await expect(projects.read("a", 2)).rejects.toThrow("not valid JSON");
    await expect(projects.read("a", 7)).rejects.toThrow("no version 7");
    expect((await projects.save("a", board("one"), "planned")).number).toBe(3);
  });

  it("never leave the folder for sessions", () => {
    for (const name of ["..", ".", "", "a/b", "../a", "a\\b"]) expect(() => projects.dir(name)).toThrow("not the name");
    expect(projects.dir("file-1.x")).toBe(join(home, "sessions", "file-1.x"));
  });
});

describe("restoring", () => {
  it("keeps an edit first, and is a part of the history", async () => {
    await projects.save("a", board("one"), "planned");
    edit(board("two"));
    const { restored, version, file } = await projects.restore("a", 1);
    expect(file).toBe(storyboard());
    expect(version?.board).toEqual(board("two"));
    expect(restored).toMatchObject({ number: 3, reason: "restored", from: 1 });
    expect(JSON.parse(readFileSync(storyboard(), "utf8"))).toEqual(board("one"));
    expect(readFileSync(join(home, "current"), "utf8")).toBe(projects.dir("a"));
    expect(await reasons()).toEqual(["1 planned -", "2 edited 1", "3 restored 1"]);
  });

  it("works over a working copy that is broken or gone, and sets a broken one aside", async () => {
    await projects.save("a", board("one"), "planned");
    edit("{ oops");
    const { invalid } = await projects.restore("a", 1);
    expect(readFileSync(invalid as string, "utf8")).toBe("{ oops");
    rmSync(storyboard());
    await projects.restore("a", 1);
    expect(JSON.parse(readFileSync(storyboard(), "utf8"))).toEqual(board("one"));
  });

  it("changes nothing when there is no such version", async () => {
    edit(board("two"));
    await expect(projects.restore("a", 4)).rejects.toThrow("no version 4");
    expect(existsSync(join(home, "sessions", "a", "versions"))).toBe(false);
    expect(JSON.parse(readFileSync(storyboard(), "utf8"))).toEqual(board("two"));
  });

  it("writes to a storyboard outside of Atogaki's folder, and leaves the current one alone", async () => {
    const file = join(home, "reel.json");
    writeFileSync(file, JSON.stringify(board("two")));
    await projects.linkOutside("a", file);
    await projects.save("a", board("one"), "edited");
    expect(await projects.workingCopy("a")).toEqual({ file, isOutside: true });
    await projects.restore("a", 1);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(board("one"));
    expect(existsSync(join(home, "current"))).toBe(false);
    expect(await reasons()).toEqual(["1 edited -", "2 edited 1", "3 restored 1"]);
  });
});
