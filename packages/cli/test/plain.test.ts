import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildPack, sampleBoards } from "@atogaki/render";
import { THEMES } from "@atogaki/stage";
import { main } from "../src/index.js";

/**
 * What the commands print without a terminal. Coding agents and scripts read
 * it, so it may only change on purpose, and never because the output for
 * people does.
 */
let root: string;
const saved = { ...process.env };

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "atogaki-plain-")));
  mkdirSync(join(root, "home"));
  process.env.ATOGAKI_HOME = join(root, "home");
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

/** Runs a command without a terminal, and gives back all of it with the scratch folder left out. */
async function run(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  let [out, err] = ["", ""];
  const spies = [
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true)),
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((err += String(chunk)), true)),
  ];
  const [input, output] = [process.stdin.isTTY, process.stdout.isTTY];
  process.stdin.isTTY = false;
  process.stdout.isTTY = false;
  try {
    const code = await main(args);
    return { code, out: out.replaceAll(root, "<root>").replace(/\d+ kB/, "<size>"), err: err.replaceAll(root, "<root>") };
  } finally {
    process.stdin.isTTY = input;
    process.stdout.isTTY = output;
    for (const spy of spies) spy.mockRestore();
  }
}

/** Saves the sample storyboard, which has every action in it. */
function board(): string {
  const file = join(root, "storyboard.json");
  writeFileSync(file, JSON.stringify(sampleBoards("core").full));
  mkdirSync(join(root, ".atogaki"), { recursive: true });
  writeFileSync(join(root, ".atogaki", "policy.json"), JSON.stringify({ policy: "public" }));
  return file;
}

it("prints help, and errors on stderr", async () => {
  expect(await run()).toMatchSnapshot();
  expect(await run("rendr")).toMatchSnapshot();
});

it("plans with the path of the storyboard on the last line", async () => {
  const fixtures = join(import.meta.dirname, "../../adapters/test/fixtures/claude-code");
  cpSync(fixtures, root, { recursive: true });
  const { code, out, err } = await run("plan", join(root, "fixture-claude.jsonl"));
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(out).toMatch(/\n<root>\/home\/sessions\/[^\n]+\/storyboard\.json\n$/);
  expect(out).toMatchSnapshot();
});

it("lists the steps and the text of a storyboard, and how to approve it", async () => {
  const file = board();
  expect(await run("validate", file)).toMatchSnapshot();
  const review = await run("review", file);
  expect(review).toMatchSnapshot();
  expect(await run("render", file)).toMatchSnapshot();
  const code = /--approve (\w+)/.exec(review.out)?.[1] as string;
  expect(await run("review", file, "--approve", code)).toMatchSnapshot();
  expect((await run("review", file)).out).toMatch(/\nAlready approved\.\n$/);
});

it("says why text is hidden", async () => {
  const file = board();
  writeFileSync(join(root, ".atogaki", "policy.json"), JSON.stringify({ policy: "abstract" }));
  const { out } = await run("review", file);
  expect(out.split("\n")[0]).toBe("Abstract mode: set by <root>/.atogaki/policy.json");
});

it("lists packs and animations", async () => {
  const dir = join(root, "sunset");
  mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "sunset", version: "1.0.0", description: "Warm evening colors", author: "Sam", license: "MIT", atogaki: { theme: "theme.json" } }));
  writeFileSync(join(dir, "theme.json"), JSON.stringify({ ...THEMES.night, id: "sunset" }));
  const { archive, release } = await buildPack(dir);
  const file = join(root, "sunset.tgz");
  writeFileSync(file, archive);
  writeFileSync(join(root, "index.json"), JSON.stringify({ v: 1, packs: [{ ...release, archive: String(pathToFileURL(file)), source: "https://example.com" }] }));
  process.env.ATOGAKI_PACKS = String(pathToFileURL(join(root, "index.json")));
  expect(await run("pack", "search")).toMatchSnapshot();
  expect(await run("pack", "install", "sunset")).toMatchSnapshot();
  expect(await run("pack", "search", "evening")).toMatchSnapshot();
  expect((await run("pack", "list")).out).toMatch(/^core +part of Atogaki\n[\s\S]*sunset +1\.0\.0 {2}installed {2}<root>\/home\/packs\/sunset\n$/);
  expect(await run("pack", "update", "sunset")).toMatchSnapshot();
  expect(await run("pack", "remove", "sunset")).toMatchSnapshot();
  expect(await run("animations", "core")).toMatchSnapshot();
  expect(await run("pack", "new", join(root, "mine"))).toMatchObject({ code: 0, out: expect.stringContaining("Test it with: atogaki pack test <root>/mine --stills stills\nHow it all works: /") });
});

it("lists what the library took in, and what it did not", async () => {
  const file = join(root, "side-scroller-arcade.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1", "-pix_fmt", "yuv420p", file]);
  expect(await run("library", "add", file, join(root, "nothing.mp4"))).toMatchSnapshot();
  expect(await run("library", "add", file)).toMatchSnapshot();
});

it("lists versions, and what changed between two", async () => {
  const file = board();
  await run("validate", file);
  const changed = sampleBoards("core").full;
  changed.steps[1]!.seconds += 0.5;
  changed.steps.splice(2, 1);
  writeFileSync(file, JSON.stringify({ ...changed, theme: "night" }));
  await run("validate", file);
  const { out } = await run("history", file);
  expect(out.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>")).toMatchSnapshot();
  expect(await run("history", file, "--diff", "1,2")).toMatchSnapshot();
});
