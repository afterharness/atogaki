import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { compareVersions, download, install, installed, listPacks, locatePack, pack, readIndex, remove, unpack } from "@atogaki/packs";

let root: string;
const saved = { ...process.env };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atogaki-packs-"));
  process.env.ATOGAKI_HOME = root;
});

afterEach(() => {
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

const files = (entries: Record<string, string>) => new Map(Object.entries(entries).map(([path, text]) => [path, Buffer.from(text)]));
const archive = (name = "sunset", version = "1.0.0", more: Record<string, string> = {}, atogaki: object = { theme: "theme.json" }) =>
  pack(files({ "package.json": JSON.stringify({ name, version, atogaki }), "theme.json": "{}", ...more }));
const sum = (data: Buffer) => createHash("sha256").update(data).digest("hex");

describe("an archive", () => {
  test("gives back what went in, whatever the order, and is the same every time", () => {
    const made = pack(files({ "b/c.txt": "x".repeat(600), a: "" }));
    expect([...unpack(made)].map(([path, data]) => [path, data.toString()])).toEqual([["a", ""], ["b/c.txt", "x".repeat(600)]]);
    expect(made.equals(pack(files({ a: "", "b/c.txt": "x".repeat(600) })))).toBe(true);
  });

  /** Changes the first header of an archive, and its checksum with it. */
  const forge = (at: number, text: string) => {
    const tar = gunzipSync(pack(files({ "aaaaaaaaaaaa.txt": "hi" })));
    tar.write(text, at, "latin1");
    const value = tar.subarray(0, 512).reduce((total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte), 0);
    tar.write(`${value.toString(8).padStart(6, "0")}\0 `, 148, "latin1");
    return gzipSync(tar);
  };

  test("cannot write outside its folder", () => {
    expect(() => pack(files({ "../up": "" }))).toThrow(/cannot be the name/);
    for (const path of ["../../up.txt\0", "/etc/passwd\0", "a/../../b\0", "a\\..\\b\0", "C:/x\0"]) expect(() => unpack(forge(0, path)), path).toThrow(/cannot have/);
    for (const type of ["1", "2", "3", "5", "x", "L"]) expect(() => unpack(forge(156, type)), type).toThrow(/cannot have/);
  });

  test("is refused when it is damaged, cut off, or something else", () => {
    const tar = gunzipSync(archive());
    expect(() => unpack(Buffer.from("hello"))).toThrow(/not the archive/);
    expect(() => unpack(gzipSync(tar.subarray(0, 700)))).toThrow(/cut off/);
    tar[0] = 65;
    expect(() => unpack(gzipSync(tar))).toThrow(/damaged/);
    expect(() => unpack(gzipSync(Buffer.alloc(60 * 1024 * 1024)))).toThrow(/too large/);
  });
});

describe("installing", () => {
  test("puts a pack where it is found by name, and takes the place of the one before", async () => {
    await install(archive("sunset", "1.0.0", { "old.txt": "" }));
    const pack = await install(archive("sunset", "1.1.0"));
    expect(pack).toEqual({ name: "sunset", version: "1.1.0", dir: join(root, "packs", "sunset"), from: "installed" });
    expect(await locatePack("sunset")).toEqual(pack);
    expect(existsSync(join(pack.dir, "old.txt"))).toBe(false);
    expect(readdirSync(join(root, "packs"))).toEqual(["sunset"]);
    expect((await listPacks()).map(({ name }) => name)).toContain("sunset");
    expect(await remove("sunset")).toBe(true);
    expect(await remove("sunset")).toBe(false);
    expect(await locatePack("sunset")).toBeNull();
  });

  test("changes nothing when the archive is not the one that was asked for, or does not work here", async () => {
    const good = archive();
    const expected = { name: "sunset", version: "1.0.0", sha256: sum(good) };
    await expect(install(archive("sunset", "1.0.0", { x: "" }), expected)).rejects.toThrow(/not the one that was published/);
    await expect(install(good, { ...expected, name: "dusk" })).rejects.toThrow(/has sunset 1\.0\.0 in it/);
    await expect(install(archive("../up"))).rejects.toThrow(/its name/);
    await expect(install(archive("core"))).rejects.toThrow(/uses itself/);
    await expect(install(archive("sunset", "1.0.0", {}, { api: 9, theme: "theme.json" }))).rejects.toThrow(/newer Atogaki/);
    expect(await installed()).toEqual([]);
    expect((await install(good, expected)).version).toBe("1.0.0");
  });

  test("leaves other things in the folder alone", async () => {
    await install(archive());
    writeFileSync(join(root, "packs", "notes.txt"), "");
    expect((await installed()).map(({ name }) => name)).toEqual(["sunset"]);
    expect(await locatePack("../packs/sunset")).toBeNull();
  });
});

test("versions are ordered by number", () => {
  expect(["1.10.0", "1.9.3", "2.0.0", "1.9.12"].sort(compareVersions)).toEqual(["1.9.3", "1.9.12", "1.10.0", "2.0.0"]);
});

test("the published list is read, with what newer versions add to it, and refused when it is another format", async () => {
  const made = archive();
  const file = join(root, "sunset.tgz");
  writeFileSync(file, made);
  const listing = {
    name: "sunset", version: "1.0.0", api: 1, description: "Warm colors", author: "Sam", license: "MIT", theme: true, sounds: false, animations: {},
    sha256: sum(made), bytes: made.length, archive: String(pathToFileURL(file)), source: "https://example.com/sunset", stars: 5,
  };
  const index = join(root, "index.json");
  process.env.ATOGAKI_PACKS = String(pathToFileURL(index));
  writeFileSync(index, JSON.stringify({ v: 1, packs: [listing] }));
  const [found] = await readIndex();
  expect(found).toMatchObject({ name: "sunset", bytes: made.length });
  expect(await install(await download(found!), found)).toMatchObject({ name: "sunset" });
  expect(readFileSync(join(root, "packs", "sunset", "theme.json"), "utf8")).toBe("{}");
  writeFileSync(index, JSON.stringify({ v: 2, packs: [] }));
  await expect(readIndex()).rejects.toThrow(/update Atogaki/);
});
