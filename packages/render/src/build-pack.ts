import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { pack as archiveOf } from "@atogaki/packs";
import { PACK_API, PackRelease } from "@atogaki/schema";
import { build, type Plugin } from "esbuild";
import { fence } from "./fence.js";
import { filePath, isInside, resolvePack } from "./pack.js";

/** A pack that is ready to be published or passed on. */
export interface BuiltPack {
  archive: Buffer;
  release: PackRelease;
}

/** The parts of a pack's `package.json` that matter to whoever installs it. */
interface About {
  name: string;
  version?: string;
  description?: string;
  author?: string | { name?: string };
  license?: string;
  atogaki: Record<string, unknown>;
}

/**
 * Recordings that every installation has, as the renderer brings them. They
 * stay where they are, since their license is for use in films and not for
 * passing them on.
 */
const PROVIDED = /^hyperframes\//;

/** Refuses npm packages in the code of a pack, as an installed pack has none. */
const onlyStage: Plugin = {
  name: "only-stage",
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, ({ path, kind }) => {
      if (kind === "entry-point") return undefined;
      if (path === "@atogaki/stage") return { path, external: true };
      return { errors: [{ text: `a published pack can only import @atogaki/stage and its own files, and not "${path}"` }] };
    });
  },
};

/**
 * Makes the archive of a pack: its code as it was written, so that people can
 * read and change what they install, and copies of the fonts and recordings
 * that it takes from npm packages, with their licenses. Only files that the
 * pack uses go in, so a stray one in the folder is never published.
 * @throws when something about the pack is missing or wrong.
 */
export async function buildPack(name: string, cwd = process.cwd()): Promise<BuiltPack> {
  const ref = await resolvePack(name, cwd);
  const dir = realpathSync(ref.dir);
  const about = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as About;
  const files = new Map<string, Buffer>();
  const add = async (path: string) => void files.set(relative(dir, realpathSync(path)).split(sep).join("/"), await readFile(path));

  if (ref.entry) for (const file of await codeOf(ref.entry, dir)) await add(file);
  for (const item of await readdir(dir)) if (/^(readme\.md|licen[cs]e(\.md|\.txt)?)$/i.test(item)) await add(join(dir, item));
  const { theme, sounds } = about.atogaki as { theme?: string; sounds?: string };
  for (const [part, folder] of [[theme, "fonts"], [sounds, "sounds"]] as const) {
    if (part) files.set(plain(part), await withCopies(resolve(dir, part), dir, folder, files));
  }

  const author = typeof about.author === "object" ? about.author.name : about.author;
  const { version, description, license } = about;
  const manifest = {
    name: about.name, version, description, author, license, type: "module",
    atogaki: { api: PACK_API, ...about.atogaki, ...(theme ? { theme: plain(theme) } : {}), ...(sounds ? { sounds: plain(sounds) } : {}) },
  };
  files.set("package.json", Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  const archive = archiveOf(files);
  const release = PackRelease.safeParse({
    name: about.name, version, description, author, license,
    api: manifest.atogaki.api,
    theme: ref.theme !== undefined,
    sounds: ref.sounds !== undefined,
    animations: ref.animations,
    sha256: createHash("sha256").update(archive).digest("hex"),
    bytes: archive.length,
  });
  if (!release.success) {
    const problems = release.error.issues.map(({ path, message }) => `  ${path.join(".")}: ${/received undefined/.test(message) ? "is missing" : message}`);
    throw new Error(`${ref.id} cannot be published yet, because of its package.json:\n${problems.join("\n")}`);
  }
  return { archive, release: release.data };
}

/** A path in a pack without the `./` that it may start with. */
const plain = (path: string) => path.split(sep).join("/").replace(/^(\.\/)+/, "");

/** The files that a pack's code is made of. */
async function codeOf(entry: string, dir: string): Promise<string[]> {
  const { metafile } = await build({
    entryPoints: [entry],
    absWorkingDir: dir,
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    outdir: "out",
    logLevel: "silent",
    plugins: [onlyStage, fence([dir])],
  });
  return Object.keys(metafile.inputs).map((path) => resolve(dir, path));
}

/**
 * Reads a theme or sounds, and copies what they name from npm packages into
 * the pack.
 * @returns the JSON, with the paths of the copies. It is left as it is when nothing had to be copied.
 */
async function withCopies(source: string, dir: string, folder: string, files: Map<string, Buffer>): Promise<Buffer> {
  const text = await readFile(source);
  const value = JSON.parse(text.toString("utf8")) as unknown;
  let changed = false;
  const visit = async (item: unknown): Promise<void> => {
    if (typeof item !== "object" || item === null) return;
    const named = item as { file?: unknown };
    if (typeof named.file === "string" && !PROVIDED.test(named.file)) {
      const path = filePath(named.file, dir);
      if (isInside(path, dir) && !path.includes(`${sep}node_modules${sep}`)) {
        files.set(relative(dir, path).split(sep).join("/"), await readFile(path));
      } else {
        const copy = `${folder}/${basename(path)}`;
        files.set(copy, await readFile(path));
        const { name, text: license } = await licenseFor(path);
        files.set(`${folder}/LICENSE-${name}.txt`, license);
        named.file = `./${copy}`;
        changed = true;
      }
    }
    for (const part of Object.values(item)) await visit(part);
  };
  await visit(value);
  return changed ? Buffer.from(`${JSON.stringify(value, null, 2)}\n`) : text;
}

/** The license of the npm package that a file is from, which has to go wherever the file goes. */
async function licenseFor(path: string): Promise<{ name: string; text: Buffer }> {
  let root = dirname(path);
  while (!existsSync(join(root, "package.json"))) root = dirname(root);
  const { name } = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { name: string };
  const file = (await readdir(root)).find((item) => /^(licen[cs]e|ofl)(\.md|\.txt)?$/i.test(item));
  if (!file) throw new Error(`${name} has no license file, so ${basename(path)} cannot be passed on with the pack`);
  return { name: name.replace(/^@/, "").replace(/\//g, "-"), text: await readFile(join(root, file)) };
}
