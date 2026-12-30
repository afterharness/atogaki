import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { install, unpack } from "@atogaki/packs";
import { buildPack, compose, resolvePack, sampleBoards } from "@atogaki/render";
import { PACK_API } from "@atogaki/schema";
import { THEMES } from "@atogaki/stage";

let root: string;
const home = process.env.ATOGAKI_HOME;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atogaki-build-"));
  process.env.ATOGAKI_HOME = join(root, "home");
});

afterEach(() => {
  process.env.ATOGAKI_HOME = home;
  rmSync(root, { recursive: true, force: true });
});

const about = { name: "sunset", version: "1.2.0", description: "Warm colors", author: { name: "Sam" }, license: "MIT" };
const beep = { layers: [{ wave: "sine", hz: 440, decay: 0.05 }] };

/** Writes a pack with code in two files, a theme with fonts from npm, sounds, and a file that has no place in it. */
function write(manifest: object = {}, files: Record<string, string> = {}): string {
  const dir = join(root, "sunset");
  const all = {
    "package.json": JSON.stringify({ ...about, scripts: { postinstall: "echo no" }, atogaki: { entry: "./src/index.ts", theme: "./theme.json", sounds: "sounds.json", animations: {} }, ...manifest }),
    "src/index.ts": 'import { definePack } from "@atogaki/stage"; import { name } from "./name.js"; export default definePack({ id: "sunset", name, animations: [] });',
    "src/name.ts": '// Said out loud.\nexport const name: string = "Sunset";',
    "theme.json": JSON.stringify({ ...THEMES.dawn, id: "sunset" }),
    "sounds.json": JSON.stringify({ voices: { a: { ...beep, takes: [{ file: "./beep.wav", from: 0, seconds: 0.1 }] }, b: { takes: [{ file: "hyperframes/dist/key.mp3", from: 0, seconds: 0.1 }] } }, cues: {} }),
    "beep.wav": "sound", "README.md": "# Sunset", LICENSE: "MIT", ".env": "KEY=secret",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

test("an archive has the code as it was written, all that it needs, and nothing else", async () => {
  const { archive, release } = await buildPack(write());
  const files = unpack(archive);
  const names = [...files.keys()];
  expect(names).toEqual(expect.arrayContaining(["LICENSE", "README.md", "beep.wav", "package.json", "sounds.json", "src/index.ts", "src/name.ts", "theme.json"]));
  expect(names.filter((name) => name.startsWith("fonts/") && name.endsWith(".woff2")).length).toBeGreaterThan(0);
  expect(names.filter((name) => name.startsWith("fonts/LICENSE-")).length).toBeGreaterThan(0);
  expect(names).not.toContain(".env");
  expect(files.get("src/name.ts")?.toString()).toContain("// Said out loud.");
  expect(files.get("sounds.json")?.toString()).toContain('"hyperframes/dist/key.mp3"');
  const manifest = JSON.parse(files.get("package.json")!.toString());
  expect(manifest).toMatchObject({ author: "Sam", atogaki: { api: PACK_API, theme: "theme.json" } });
  expect(manifest.scripts).toBeUndefined();
  expect(release).toMatchObject({ name: "sunset", version: "1.2.0", author: "Sam", theme: true, sounds: true, bytes: archive.length });
  expect((await buildPack(join(root, "sunset"))).release.sha256).toBe(release.sha256);
});

test("an archive that is installed can be used, with the fonts that came with it", async () => {
  const { archive, release } = await buildPack(write({}, { "sounds.json": JSON.stringify({ voices: { a: beep }, cues: {} }) }));
  const { dir } = await install(archive, release);
  const pack = await resolvePack("sunset", root);
  expect(pack.theme?.files.every(({ file }) => existsSync(join(dir, file)))).toBe(true);
  expect(await compose(sampleBoards("sunset").tiny, { size: "1:1", dir: join(root, "out") })).toBeTruthy();
});

test("a pack is not built while something about it is missing, or it needs an npm package", async () => {
  await expect(buildPack(write({ license: undefined, version: "one", name: "Sun Set" }))).rejects.toThrow(/name: must be lowercase[\s\S]*version: must be a version[\s\S]*license: is missing/);
  await expect(buildPack(write({}, { "src/name.ts": 'import { z } from "zod"; export const name = String(z);' }))).rejects.toThrow(/can only import @atogaki\/stage.*"zod"/);
});
