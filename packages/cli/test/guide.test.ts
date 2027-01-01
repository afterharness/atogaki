import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { checkTheme, compose, resolvePack, sampleBoards } from "@atogaki/render";
import { PACK_API, parsePackManifest, parseSounds, parseTheme } from "@atogaki/schema";
import * as stage from "@atogaki/stage";
import { guide, newPack } from "../src/new-pack.js";

let root: string;
const text = readFileSync(guide(), "utf8");

beforeAll(() => void (root = mkdtempSync(join(tmpdir(), "atogaki-guide-"))));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The code blocks in one language in a part of the guide. */
function blocks(part: string, language: string): string[] {
  const from = text.indexOf(`\n## ${part}\n`);
  const next = text.indexOf("\n## ", from + 1);
  if (from < 0) throw new Error(`the guide has no part "${part}"`);
  const body = text.slice(from, next < 0 ? undefined : next);
  return Array.from(body.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, "g")), (match) => match[1] as string);
}

it("shows a pack that works and passes a type check, when all of its parts are put together", async () => {
  const { dir } = await newPack(join(root, "my-pack"));
  const [manifest, themeOnly] = blocks("Write a pack", "json");
  const [code] = blocks("Animations", "js");
  writeFileSync(join(dir, "package.json"), manifest as string);
  writeFileSync(join(dir, "index.js"), code as string);
  writeFileSync(join(dir, "theme.json"), blocks("Themes", "json")[0] as string);
  const pack = await resolvePack(dir);
  expect(pack.animations).toEqual({ run: ["shockwave"] });
  expect(checkTheme(pack.theme!)).toEqual([]);
  await expect(compose(sampleBoards(dir).tiny, { size: "1:1", dir: join(root, "film"), mute: true })).resolves.toBeTruthy();
  const tsc = join(import.meta.dirname, "../../../node_modules/typescript/bin/tsc");
  expect(() => execFileSync(process.execPath, [tsc, "-p", dir])).not.toThrow();
  expect(parsePackManifest(JSON.parse(themeOnly as string).atogaki).theme).toBe("theme.json");
}, 30_000);

it("shows a cold open that works and passes a type check", async () => {
  const { dir } = await newPack(join(root, "my-opening"));
  const manifest = { name: "my-pack", type: "module", atogaki: { api: PACK_API, entry: "index.js", openings: { strips: "The picture falls into strips" } } };
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "index.js"), blocks("Cold opens", "js")[0] as string);
  const board = { ...sampleBoards(dir).tiny, open: { seconds: 1.3, step: "t3" } };
  const film = await compose(board, { size: "1:1", dir: join(root, "opening"), mute: true });
  expect(readFileSync(join(film, "index.html"), "utf8")).toContain('"openings":[{"id":"my-pack/strips","step":"t3","seconds":1.3}]');
  const tsc = join(import.meta.dirname, "../../../node_modules/typescript/bin/tsc");
  expect(() => execFileSync(process.execPath, [tsc, "-p", dir])).not.toThrow();
}, 30_000);

it("shows a theme and sounds that are valid, and the current version of the pack API", () => {
  expect(parseTheme(blocks("Themes", "json")[0] as string).id).toBe("sunset");
  const [sounds, voice] = blocks("Sounds", "json");
  expect(() => parseSounds(sounds as string)).not.toThrow();
  expect(() => parseSounds(JSON.stringify({ voices: { key: JSON.parse(voice as string) }, cues: {} }))).not.toThrow();
  expect(text).toContain(`"api": ${PACK_API}`);
  expect(text).toContain(`which is ${PACK_API}.`);
});

it("only names helpers that the stage has", () => {
  const from = text.indexOf("\n### Helpers\n");
  const tables = text.slice(from, text.indexOf("\n### Rules\n", from));
  const names = Array.from(tables.matchAll(/^\| (`.*?`) \| /gm), (match) => Array.from((match[1] as string).matchAll(/`(\w+)/g), (name) => name[1] as string)).flat();
  expect(names.length).toBeGreaterThan(15);
  expect(names.filter((name) => !(name in stage))).toEqual([]);
});
