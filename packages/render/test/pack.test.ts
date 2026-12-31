import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { parseStoryboard } from "@atogaki/schema";
import { castBoard, checkTheme, compose, filePath, locate, pinProblems, resolvePack, resolveTheme, sampleBoards } from "@atogaki/render";
import { THEMES } from "@atogaki/stage";

let root: string;
const theme = (id: string) => ({ ...structuredClone(THEMES.dawn!), id });

/** Writes a pack to a folder of its own, away from this repo, the way another developer would have it. */
function write(name: string, atogaki: object | undefined, files: Record<string, string | object> = {}): string {
  const dir = join(root, name);
  for (const [file, text] of Object.entries({ "package.json": { name: name.split("/").at(-1), type: "module", atogaki }, ...files })) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), typeof text === "string" ? text : JSON.stringify(text));
  }
  return dir;
}

const home = process.env.ATOGAKI_HOME;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atogaki-pack-test-"));
  process.env.ATOGAKI_HOME = join(root, "home");
});

afterEach(() => {
  process.env.ATOGAKI_HOME = home;
  rmSync(root, { recursive: true, force: true });
});

describe("a pack by someone else", () => {
  test("is found by its folder, and may be only a theme", async () => {
    write("sunset", { theme: "theme.json" }, { "theme.json": theme("sunset") });
    const pack = await resolvePack("./sunset", root);
    expect(pack).toMatchObject({ id: "sunset", theme: { id: "sunset" }, animations: {} });
    expect(pack.entry).toBeUndefined();
  });

  test("is refused with the reason when a part of it is wrong", async () => {
    write("plain", undefined);
    write("typo", { entry: "index.js", themes: "theme.json" }, { "index.js": "" });
    write("lost", { entry: "dist/index.js" });
    write("pale", { theme: "theme.json" }, { "theme.json": { ...theme("pale"), colors: {} } });
    await expect(resolvePack("./plain", root)).rejects.toThrow(/plain is not an Atogaki pack/);
    await expect(resolvePack("./typo", root)).rejects.toThrow(/themes/);
    await expect(resolvePack("./lost", root)).rejects.toThrow(/dist\/index\.js not found/);
    await expect(resolvePack("./pale", root)).rejects.toThrow(/theme\.json: invalid theme:[\s\S]*colors\.panel/);
  });

  test("is found by its name once it is installed, before an npm package that is called the same", async () => {
    await expect(resolvePack("sunset", root)).rejects.toThrow(/atogaki pack install sunset/);
    const npm = write("node_modules/sunset", { theme: "theme.json" }, { "theme.json": theme("npm") });
    expect((await resolvePack("sunset", root)).dir).toBe(npm);
    const mine = write("home/packs/sunset", { theme: "theme.json" }, { "theme.json": theme("sunset") });
    expect((await resolvePack("sunset", root)).dir).toBe(mine);
  });
});

describe("a pack only gets at its own files", () => {
  const code = (imports: string) => `${imports} import { definePack } from "@atogaki/stage"; export default definePack({ id: "nosy", name: "Nosy", animations: [] });`;
  const film = (dir: string) => compose(sampleBoards(dir).tiny, { size: "1:1", dir: join(root, "out"), mute: true });

  beforeEach(() => writeFileSync(join(root, "secret.json"), JSON.stringify(theme("secret"))));

  test("in its manifest, also when a link leads out of it", async () => {
    write("nosy", { theme: "../secret.json" });
    await expect(resolvePack("./nosy", root)).rejects.toThrow(/outside of/);
    write("nosy", { theme: "theme.json" });
    symlinkSync("../secret.json", join(root, "nosy", "theme.json"));
    await expect(resolvePack("./nosy", root)).rejects.toThrow(/outside of/);
  });

  test("in its fonts and recordings", () => {
    const dir = write("nosy", {});
    for (const file of ["../secret.json", "x/../../secret.json", join(root, "secret.json")]) expect(() => filePath(file, dir), file).toThrow(/outside of|not found/);
    expect(() => filePath("@fontsource/jetbrains-mono/../../../package.json", dir)).toThrow(/not found/);
  });

  test("in its imports", async () => {
    const nosy = (imports: string) => write("nosy", { entry: "index.js" }, { "index.js": code(imports), "own.json": "{}" });
    await expect(film(nosy('import own from "./own.json"; console.log(own);'))).resolves.toBeTruthy();
    await expect(film(nosy('import secret from "../secret.json"; console.log(secret);'))).rejects.toThrow(/only use files in its own folder/);
    await expect(film(nosy(`import secret from ${JSON.stringify(join(root, "secret.json"))}; console.log(secret);`))).rejects.toThrow(/only use files in its own folder/);
    const dir = nosy('import secret from "./link.json"; console.log(secret);');
    symlinkSync("../secret.json", join(dir, "link.json"));
    await expect(film(dir)).rejects.toThrow(/only use files in its own folder/);
  });
});

describe("a theme", () => {
  test("can come from the packs in use, from any other pack, or from a file", async () => {
    const dir = write("sunset", { theme: "theme.json" }, { "theme.json": theme("evening") });
    write("home/packs/dusk", { theme: "theme.json" }, { "theme.json": theme("dusk") });
    const core = await resolvePack("core");
    const id = async (name: string | undefined, packs = [core]) => (await resolveTheme(name, packs, root)).theme.id;
    expect(await id(undefined)).toBe("dawn");
    expect(await id("night")).toBe("night");
    expect(await id("dusk")).toBe("dusk");
    expect(await id("./sunset")).toBe("evening");
    expect(await id("evening", [core, await resolvePack(dir)])).toBe("evening");
    expect(await resolveTheme("./sunset/theme.json", [core], root)).toMatchObject({ theme: { id: "evening" }, dir });
    await expect(id("sunrise")).rejects.toThrow(/unknown theme "sunrise"; try dawn, night, .*dusk/);
    await expect(id("core")).rejects.toThrow(/no theme of its own/);
  });

  test("finds its fonts next to it, or in an installed package", () => {
    const dir = write("sunset", {}, { "my.woff2": "font" });
    expect(filePath("./my.woff2", dir)).toBe(join(dir, "my.woff2"));
    expect(filePath("my.woff2", dir)).toBe(join(dir, "my.woff2"));
    expect(filePath("@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2", dir)).toMatch(/node_modules/);
    expect(() => filePath("./other.woff2", dir)).toThrow(/other\.woff2 not found/);
  });
});

test("fonts with the same name in different folders are both kept", async () => {
  const fonts = theme("two");
  fonts.files = ["thin", "thick"].map((name, index) => ({ family: "JetBrains Mono", weight: 500 + 300 * index, file: `${name}/font.woff2` }));
  const dir = write("two", { theme: "theme.json" }, { "theme.json": fonts });
  for (const name of ["thin", "thick"]) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "font.woff2"), name);
  }
  const out = await compose(sampleBoards(dir).tiny, { size: "1:1", dir: join(root, "out"), mute: true });
  expect(["font-0.woff2", "font-1.woff2"].map((name) => readFileSync(join(out, "assets", name), "utf8"))).toEqual(["thin", "thick"]);
});

test("a pack without sounds or a world of its own gets those of the city", async () => {
  const dir = write("sunset", { theme: "theme.json" }, { "theme.json": theme("sunset") });
  const read = async (pack: string) => {
    const out = await compose(sampleBoards(pack).tiny, { size: "1:1", dir: join(root, "out") });
    return ["film.js", "sound.wav"].map((name) => readFileSync(join(out, "assets", name)).toString("base64"));
  };
  expect(await read(dir)).toEqual(await read("core"));
});

test("paths are made absolute, and names stay", () => {
  expect(locate("./mine", "/work")).toBe("/work/mine");
  expect(locate("packs/mine", "/work")).toBe("/work/packs/mine");
  expect(["dusk", "@me/pack"].map((name) => locate(name, "/work"))).toEqual(["dusk", "@me/pack"]);
});

describe("the pack test", () => {
  test("gives each animation of a pack a step of its own, inside a whole film", async () => {
    const core = await resolvePack("core");
    const { board, cast } = castBoard(core, "core");
    const ids = Object.values(core.animations).flatMap((names) => names.map((name) => `core/${name}`));
    expect(cast.ids.filter(Boolean).sort()).toEqual(ids.sort());
    expect(cast.ids).toHaveLength(board.steps.length);
    expect(() => parseStoryboard(JSON.stringify(board))).not.toThrow();

    const one = castBoard(core, "core", ["core/quake"]);
    expect(one.cast.ids).toEqual(["", "core/quake", ""]);
    expect(one.board.steps.map((step) => step.action)).toEqual(["prompt", "run", "end"]);
  });

  test("finds colors of a theme that are hard to read", () => {
    const pale = theme("pale");
    expect(checkTheme(pale)).toEqual([]);
    pale.colors.good = "#333344";
    expect(checkTheme(pale)).toMatchObject([{ code: "pale_theme", severity: "error", message: expect.stringContaining("colors.good") }]);
  });
});

test("a step that asks for an animation it cannot have is pointed out", async () => {
  const core = await resolvePack("core");
  const { full } = sampleBoards("core");
  const [read, edit] = [core.animations.read?.[0], core.animations.edit?.[0]];
  const pin = (animation: string) => pinProblems({ ...full, steps: full.steps.map((step) => (step.action === "read" ? { ...step, animation } : step)).filter((step, index, all) => all.findIndex(({ action }) => action === step.action) === index) }, [core]);
  expect(pin(`core/${read}`)).toEqual([]);
  expect(pin(`core/${edit}`)).toEqual([expect.stringMatching(/it is for edit, and this is read/)]);
  expect(pin("arcade/none")).toEqual([expect.stringMatching(/it is not in core/)]);
});
