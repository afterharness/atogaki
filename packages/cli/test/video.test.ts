import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Catalog, isReadable, Projects } from "@atogaki/library";
import { render, sampleBoards } from "@atogaki/render";
import type { Storyboard } from "@atogaki/schema";
import { approve, openProject, type Project } from "../src/store.js";
import { applyPolicy, checkNames, renderVideo, restyle, type Listener } from "../src/video.js";

/** Everything but the browser is real: a render only leaves a short test film where the video should be. */
vi.mock("@atogaki/render", async (original) => ({ ...(await original<typeof import("@atogaki/render")>()), render: vi.fn() }));

const saved = { ...process.env };
let root: string;
let project: Project;
/** What a listener heard, in order. */
let heard: string[];
/** The folders that were rendered from. */
let folders: string[];

const listener: Listener = {
  note: (text) => void heard.push(`note: ${text}`),
  rendered: ({ file }) => void heard.push(`rendered: ${file}`),
  progress: (work) => work((percent) => void heard.push(`${percent}%`)),
};

const settings = () => ({ size: "16:9", format: "mp4", output: join(root, "reel.mp4") }) as const;

beforeEach(async () => {
  [heard, folders] = [[], []];
  root = mkdtempSync(join(tmpdir(), "atogaki-"));
  mkdirSync(join(root, ".atogaki"));
  process.env.ATOGAKI_HOME = join(root, "home");
  writeFileSync(join(root, "storyboard.json"), JSON.stringify(sampleBoards("core").full));
  project = await openProject(join(root, "storyboard.json"));
  vi.mocked(render).mockReset().mockImplementation(async (dir, { output, onProgress }) => {
    expect(existsSync(dir)).toBe(true);
    folders.push(dir);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1", "-pix_fmt", "yuv420p", output]);
    onProgress?.(100);
    return output;
  });
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

describe("rendering", () => {
  it("does nothing until exactly this text is approved", async () => {
    const other: Storyboard = structuredClone(project.board);
    for (const step of other.steps) if (step.action === "prompt") step.data.text = "Something else";
    await approve(other);
    await expect(renderVideo(project, project.board, settings(), listener)).rejects.toThrow("approved");
    expect(render).not.toHaveBeenCalled();
    expect(existsSync(settings().output)).toBe(false);
    expect(existsSync(project.dir)).toBe(false);
  });

  it("reports the video, keeps its storyboard and its reel, and cleans up", async () => {
    await approve(project.board);
    const video = await renderVideo(project, project.board, settings(), listener);
    expect(video).toMatchObject({ file: settings().output, seconds: expect.any(Number) });
    expect(heard).toEqual(["100%", `rendered: ${video.file}`]);
    const [name] = readdirSync(join(root, "home", "sessions"));
    expect((await new Projects(join(root, "home")).list(name as string)).filter(isReadable)).toHaveLength(1);
    expect((await new Catalog(join(root, "home")).find(video.file))?.storyboard).toEqual({ project: name, version: 1 });
    expect(readdirSync(project.dir).filter((entry) => entry.startsWith("composition-"))).toEqual([]);
  });

  it("gives every video a folder of its own, also when one process makes two at once", async () => {
    await approve(project.board);
    await Promise.all(["a.mp4", "b.mp4"].map((name) => renderVideo(project, project.board, { ...settings(), output: join(root, name) }, listener)));
    expect(new Set(folders).size).toBe(2);
  });

  it("cleans up after a render that failed, and keeps nothing of it", async () => {
    await approve(project.board);
    vi.mocked(render).mockRejectedValue(new Error("render failed"));
    await expect(renderVideo(project, project.board, settings(), listener)).rejects.toThrow("render failed");
    expect(existsSync(project.dir) ? readdirSync(project.dir) : []).toEqual([]);
    expect(await new Catalog(join(root, "home")).find(settings().output)).toBeNull();
  });
});

describe("a storyboard about to be shown", () => {
  it("follows the policy of its folder, and says why", async () => {
    expect((await applyPolicy(project, listener.note)).mode).toBe("public");
    writeFileSync(join(root, ".atogaki", "policy.json"), JSON.stringify({ policy: "abstract" }));
    expect((await applyPolicy(project, listener.note)).mode).toBe("abstract");
    expect(heard).toEqual([expect.stringContaining("Abstract mode: set by")]);
    writeFileSync(join(root, ".atogaki", "policy.json"), JSON.stringify({ policy: "deny" }));
    await expect(applyPolicy(project, listener.note)).rejects.toThrow("not allowed");
  });

  it("may not hold a name that its folder blocks", async () => {
    const [prompt] = project.board.steps;
    if (prompt?.action === "prompt") prompt.data.text = "Codename Heron";
    await checkNames(project.board, root);
    writeFileSync(join(root, ".atogaki", "policy.json"), JSON.stringify({ blocklist: ["heron"] }));
    await expect(checkNames(project.board, root)).rejects.toThrow("a name on your blocklist");
  });

  it("changes only the parts of its look that are given", () => {
    const board = { pack: "core", theme: "night", animations: ["core/*"] };
    expect(restyle(board, { with: [], animations: [] })).toEqual(board);
    expect(restyle(board, { pack: "./mine", with: ["arcade"] })).toEqual({ ...board, pack: join(process.cwd(), "mine"), with: ["arcade"] });
  });
});
