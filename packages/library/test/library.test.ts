import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Catalog, importReels, probe, toView, type Reel } from "@atogaki/library";

let samples: string;
let root: string;
let home: string;
let catalog: Catalog;
const savedFfmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;

/** Makes a one second video with ffmpeg's own test picture. */
const makeVideo = (file: string, size: string) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=size=${size}:rate=10:duration=1`, "-pix_fmt", file.endsWith(".gif") ? "rgb8" : "yuv420p", file]);

beforeAll(() => {
  samples = mkdtempSync(join(tmpdir(), "atogaki-samples-"));
  makeVideo(join(samples, "wide.mp4"), "320x180");
  makeVideo(join(samples, "square.gif"), "120x120");
  makeVideo(join(samples, "tall.mp4"), "180x320");
  makeVideo(join(samples, "odd.mp4"), "240x320");
});

afterAll(() => rmSync(samples, { recursive: true, force: true }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atogaki-library-"));
  home = join(root, "home");
  catalog = new Catalog(home);
});

afterEach(() => {
  if (savedFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH;
  else process.env.HYPERFRAMES_FFMPEG_PATH = savedFfmpeg;
  rmSync(root, { recursive: true, force: true });
});

/** Puts a copy of a sample video in the test's folder. */
function video(name: string, sample = "wide.mp4"): string {
  const file = join(root, name);
  copyFileSync(join(samples, sample), file);
  return file;
}

function reel(file: string, changes: Partial<Reel> = {}): Omit<Reel, "id" | "favorite" | "tags"> {
  return {
    title: "A reel", file, format: "mp4", size: "16:9", width: 320, height: 180, seconds: 1, bytes: 1,
    created: "2026-01-01T00:00:00.000Z", pack: "core", with: [], theme: null, cut: null, tier: null,
    mode: null, harness: null, commit: null, work: null, beats: [], ...changes,
  };
}

const libraryFile = () => join(home, "library.json");

describe("catalog", () => {
  it("remembers uploads of a video until it is rendered anew", async () => {
    const old = await catalog.add(reel("/v/a.mp4"));
    const upload = { platform: "youtube-shorts", url: "https://www.youtube.com/watch?v=a", privacy: "private" as const, at: "2026-01-02T00:00:00.000Z" };
    await catalog.addPublication(old, upload);
    expect((await catalog.update(old.id, { title: "New" }))?.published).toEqual([upload]);

    const anew = await catalog.add(reel("/v/a.mp4", { created: "2026-02-01T00:00:00.000Z" }));
    expect(anew.published).toBeUndefined();
    expect(await catalog.addPublication(old, upload)).toBeNull();
    expect((await catalog.get(old.id))?.published).toBeUndefined();
  });

  it("keeps fields of a newer version when it saves, but never hands them out", async () => {
    await catalog.add(reel("/v/a.mp4"));
    const other = await catalog.add(reel("/v/b.mp4"));
    const library = JSON.parse(readFileSync(libraryFile(), "utf8")) as { reels: Record<string, unknown>[] };
    writeFileSync(libraryFile(), JSON.stringify({ ...library, later: 1, reels: library.reels.map((item) => ({ ...item, secret: "x" })) }));
    const saved = () => JSON.parse(readFileSync(libraryFile(), "utf8")) as { later?: number; reels: { file: string; secret?: string }[] };

    expect(JSON.stringify(await Promise.all((await catalog.list()).map(toView)))).not.toContain("secret");
    expect(await catalog.update(other.id, { title: "New" })).not.toHaveProperty("secret");
    expect(saved().later).toBe(1);
    expect(saved().reels.map(({ secret }) => secret)).toEqual(["x", "x"]);
    // They were about the earlier video.
    await catalog.add(reel("/v/a.mp4", { created: "2026-02-01T00:00:00.000Z" }));
    expect(Object.fromEntries(saved().reels.map(({ file, secret }) => [file, secret]))).toEqual({ "/v/a.mp4": undefined, "/v/b.mp4": "x" });
  });

  it("finds a reel by its video, and tells the web app only that its storyboard was kept", async () => {
    const added = await catalog.add(reel("/v/a.mp4", { storyboard: { project: "session-id", version: 2 } }));
    expect(await catalog.find("/v/../v/a.mp4")).toEqual(added);
    expect(await catalog.find("/v/b.mp4")).toBeNull();
    const view = await toView(added);
    expect(view.versioned).toBe(true);
    expect(JSON.stringify(view)).not.toContain("session-id");
    expect((await toView(await catalog.add(reel("/v/b.mp4")))).versioned).toBe(false);
  });

  it("is empty without a file and lists newest first", async () => {
    expect(await catalog.list()).toEqual([]);
    await catalog.add(reel("/v/new.mp4", { created: "2026-03-01T00:00:00Z" }));
    await catalog.add(reel("/v/old.mp4", { created: "2026-01-01T00:00:00Z" }));
    await catalog.add(reel("/v/mid.mp4", { created: "2026-02-01T00:00:00Z" }));
    expect((await catalog.list()).map(({ file }) => file)).toEqual(["/v/new.mp4", "/v/mid.mp4", "/v/old.mp4"]);
    expect(JSON.parse(readFileSync(libraryFile(), "utf8")).v).toBe(1);
  });

  it("replaces a video at the same path but keeps the favorite, the tags, and no old poster", async () => {
    const file = video("a.mp4");
    const { id } = await catalog.add(reel(file));
    await catalog.update(id, { favorite: true, tags: ["launch"] });
    const poster = (await catalog.poster(id)) as string;
    const again = await catalog.add(reel(file, { title: "Again", pack: "arcade" }));
    expect(again).toMatchObject({ id, title: "Again", pack: "arcade", favorite: true, tags: ["launch"] });
    expect(await catalog.list()).toEqual([again]);
    expect(existsSync(poster)).toBe(false);
  });

  it("keeps every reel when several catalogs add at once", async () => {
    const other = new Catalog(home);
    await Promise.all(Array.from({ length: 30 }, (_, i) => (i % 2 ? catalog : other).add(reel(`/v/${i}.mp4`))));
    expect(await catalog.list()).toHaveLength(30);
    expect(readdirSync(home)).toEqual(["library.json"]);
  });

  it("clears a lock that was left behind and waits for a fresh one", async () => {
    mkdirSync(home);
    const lock = join(home, "library.lock");
    writeFileSync(lock, "crashed");
    utimesSync(lock, new Date(0), new Date(0));
    await catalog.add(reel("/v/a.mp4"));
    expect(existsSync(lock)).toBe(false);

    writeFileSync(lock, "busy");
    let isDone = false;
    const adding = catalog.add(reel("/v/b.mp4")).then(() => (isDone = true));
    await new Promise((done) => setTimeout(done, 150));
    expect(isDone).toBe(false);
    rmSync(lock);
    await adding;
    expect(await catalog.list()).toHaveLength(2);
  });

  it.each(["{ nope", '{"v":2,"reels":[]}', '{"v":1,"reels":[{"id":"x"}]}', ""])("never overwrites a broken file: %s", async (text) => {
    mkdirSync(home);
    writeFileSync(libraryFile(), text);
    await expect(catalog.list()).rejects.toThrow(libraryFile());
    await expect(catalog.add(reel("/v/a.mp4"))).rejects.toThrow(libraryFile());
    await expect(catalog.remove("abcdef012345")).rejects.toThrow(libraryFile());
    expect(readFileSync(libraryFile(), "utf8")).toBe(text);
    expect(readdirSync(home)).toEqual(["library.json"]);
  });

  it("goes on after a change that failed", async () => {
    await expect(catalog.add(reel("/v/a.mp4", { title: "" }))).rejects.toThrow();
    await catalog.add(reel("/v/a.mp4"));
    expect(await catalog.list()).toHaveLength(1);
  });

  it("cleans and checks what a person changes", async () => {
    const { id } = await catalog.add(reel("/v/a.mp4"));
    const updated = await catalog.update(id, { title: "  New name ", tags: [" a", "a ", "b"] });
    expect(updated).toMatchObject({ title: "New name", tags: ["a", "b"], pack: "core" });
    expect(await catalog.update(id, { title: undefined, pack: null })).toMatchObject({ title: "New name", pack: null });
    await expect(catalog.update(id, { title: "   " })).rejects.toThrow();
    await expect(catalog.update(id, { file: "/etc/passwd" } as never)).rejects.toThrow();
    expect(await catalog.update("abcdef012345", { favorite: true })).toBeNull();
  });

  it.each(["../library", "../../etc/abc", "ABCDEF012345", "abcdef01234", "abcdef012345\n", ""])("treats an unsafe id as unknown: %j", async (id) => {
    await catalog.add(reel("/v/a.mp4"));
    expect(await catalog.get(id)).toBeNull();
    expect(await catalog.update(id, { favorite: true })).toBeNull();
    expect(await catalog.poster(id)).toBeNull();
    expect(await catalog.remove(id, { file: true })).toBe(false);
    expect(await catalog.list()).toHaveLength(1);
  });
});

describe("removal", () => {
  it("removes the entry and the poster, and the video only when asked", async () => {
    const file = video("a.mp4");
    const { id } = await catalog.add(reel(file));
    const poster = (await catalog.poster(id)) as string;
    expect(await catalog.remove(id)).toBe(true);
    expect([existsSync(file), existsSync(poster)]).toEqual([true, false]);
    expect(await catalog.remove(id)).toBe(false);

    await catalog.add(reel(file));
    expect(await catalog.remove(id, { file: true })).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it("accepts a video that is already gone, and keeps the entry when deleting fails", async () => {
    const gone = await catalog.add(reel(join(root, "gone.mp4")));
    expect(await catalog.remove(gone.id, { file: true })).toBe(true);
    const folder = join(root, "folder.mp4");
    mkdirSync(folder);
    const stuck = await catalog.add(reel(folder));
    await expect(catalog.remove(stuck.id, { file: true })).rejects.toThrow();
    expect(await catalog.get(stuck.id)).toEqual(stuck);
  });
});

describe("posters", () => {
  it("makes one picture for everyone who asks at the same time", async () => {
    const log = join(root, "runs");
    const wrapper = join(root, "ffmpeg");
    writeFileSync(wrapper, `#!/bin/sh\necho run >> '${log}'\nexec '${execFileSync("which", ["ffmpeg"]).toString().trim()}' "$@"\n`);
    chmodSync(wrapper, 0o755);
    process.env.HYPERFRAMES_FFMPEG_PATH = wrapper;
    const { id } = await catalog.add(reel(video("a.mp4")));
    const posters = await Promise.all([1, 2, 3, 4].map(() => catalog.poster(id)));
    expect(new Set(posters)).toEqual(new Set([join(home, "posters", `${id}.jpg`)]));
    await catalog.poster(id);
    expect(readFileSync(log, "utf8")).toBe("run\n");
    const poster = posters[0] as string;
    expect([...readFileSync(poster).subarray(0, 2)]).toEqual([0xff, 0xd8]);
    const width = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width", "-of", "csv=p=0", poster]);
    expect(width.toString().trim()).toBe("960");
    expect(readdirSync(join(home, "posters"))).toEqual([`${id}.jpg`]);
  });

  it("does not keep a picture of a video that was replaced meanwhile", async () => {
    const log = join(root, "runs");
    const wrapper = join(root, "ffmpeg");
    writeFileSync(wrapper, `#!/bin/sh\necho run >> '${log}'\nsleep 0.3\nexec ffmpeg "$@"\n`);
    chmodSync(wrapper, 0o755);
    process.env.HYPERFRAMES_FFMPEG_PATH = wrapper;
    const file = video("a.mp4");
    const { id } = await catalog.add(reel(file));
    const drawing = catalog.poster(id);
    while (!existsSync(log)) await new Promise((done) => setTimeout(done, 5));
    await catalog.add(reel(file, { created: "2026-02-02T00:00:00Z" }));
    expect(existsSync((await drawing) as string)).toBe(true);
    expect(readFileSync(log, "utf8")).toBe("run\nrun\n");
  });

  it("has none for a missing or unreadable video", async () => {
    const missing = await catalog.add(reel(join(root, "gone.mp4")));
    expect(await catalog.poster(missing.id)).toBeNull();
    const file = join(root, "text.mp4");
    writeFileSync(file, "not a video");
    const broken = await catalog.add(reel(file));
    expect(await catalog.poster(broken.id)).toBeNull();
    expect(readdirSync(join(home, "posters"))).toEqual([]);
  });
});

describe("import", () => {
  it("measures videos", async () => {
    const wide = join(samples, "wide.mp4");
    expect(await probe(wide)).toEqual({ width: 320, height: 180, seconds: 1, bytes: statSync(wide).size, size: "16:9", format: "mp4" });
    expect(await probe(join(samples, "square.gif"))).toMatchObject({ size: "1:1", format: "gif" });
    expect(await probe(join(samples, "tall.mp4"))).toMatchObject({ size: "9:16" });
    expect(await probe(join(samples, "odd.mp4"))).toMatchObject({ size: null });
  });

  it.each([
    ["arcade-side-scroller-core.mp4", "Arcade side scroller", "core"],
    ["blueprint-pack.mp4", "Blueprint pack", "blueprint"],
    ["pack-blueprint.mp4", "Pack blueprint", "blueprint"],
    ["terminal.mp4", "Terminal", "terminal"],
    ["abstract-mode-1x1.mp4", "Abstract mode", null],
    ["whole-build-terminal-1x1.mp4", "Whole build", "terminal"],
    ["whole-build-terminal-sound.mp4", "Whole build terminal sound", "terminal"],
    ["redaction.mp4", "Redaction", null],
  ])("reads %s", async (name, title, pack) => {
    const { added } = await importReels(catalog, [video(name)]);
    expect(added).toMatchObject([{ title, pack }]);
  });

  it("takes a folder, skips what it cannot use, and says why", async () => {
    const folder = join(root, "reels");
    mkdirSync(join(folder, "deeper"), { recursive: true });
    const first = video("reels/first.mp4");
    video("reels/deeper/hidden.mp4");
    video("reels/second.gif", "square.gif");
    writeFileSync(join(folder, "notes.txt"), "");
    writeFileSync(join(folder, "broken.mp4"), "no");
    utimesSync(first, new Date("2026-01-02T03:04:05Z"), new Date("2026-01-02T03:04:05Z"));
    const { added, skipped } = await importReels(catalog, [folder, first, join(folder, "notes.txt"), join(root, "none.mp4")], { pack: "mine" });
    expect(added).toMatchObject([
      { file: first, created: "2026-01-02T03:04:05.000Z", pack: "mine", work: null, beats: [], favorite: false },
      { format: "gif", size: "1:1", pack: "mine" },
    ]);
    expect(skipped.map(({ reason }) => reason)).toEqual([
      expect.stringContaining("not a readable video"), "already in the library", "not an .mp4 or .gif file", "not found",
    ]);
    expect((await importReels(catalog, [folder])).added).toEqual([]);
  });

  it("hides the folder from the web app and notices missing videos", async () => {
    const file = video("a.mp4");
    const added = await catalog.add(reel(file));
    const view = await toView(added);
    expect(view).toMatchObject({ id: added.id, name: "a.mp4", missing: false });
    expect(view).not.toHaveProperty("file");
    rmSync(file);
    expect((await toView(added)).missing).toBe(true);
  });
});
