import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parsePackManifest, parseSounds, parseTheme, type Sounds } from "@atogaki/schema";
import { THEMES, type Theme } from "@atogaki/stage";

/** A pack found on disk. Its code has not been run, only located. */
export interface PackRef {
  id: string;
  /** Browser entry point, bundled into the page. A pack of only a theme or sounds has none. */
  entry?: string;
  /** Folder that its fonts and recordings are resolved from. */
  dir: string;
  /** The pack's own theme, if it ships one. */
  theme?: Theme;
  /** Its own sounds, if it has any. */
  sounds?: Sounds;
  /** Names of its animations by action, as its manifest lists them. */
  animations: Record<string, string[]>;
}

/** A theme and the folder that its fonts are resolved from. */
export interface ThemeRef {
  theme: Theme;
  dir: string;
}

const BUILT_IN = new Set(["core", "arcade", "blueprint", "terminal"]);

/** Whether a name is the path of a pack or theme instead of its name. */
const isPath = (name: string) => isAbsolute(name) || name.startsWith(".");

/** Makes the path of a pack or theme absolute, so that it works from any folder, and leaves names alone. */
export const locate = (name: string, from = process.cwd()): string => (isPath(name) ? resolve(from, name) : name);

/**
 * Reads and checks one of a pack's JSON files.
 * @throws naming the file and what is wrong with it.
 */
async function readPart<T>(file: string, parse: (text: string) => T): Promise<T> {
  const text = await readFile(file, "utf8").catch(() => {
    throw new Error(`${file} not found`);
  });
  try {
    return parse(text);
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Finds a package's folder by walking up `node_modules`, without loading it. */
function findPackage(name: string, from: string): string | null {
  const paths = createRequire(pathToFileURL(join(from, "_.js"))).resolve.paths(name) ?? [];
  return paths.map((path) => join(path, name)).find((path) => existsSync(join(path, "package.json"))) ?? null;
}

/**
 * Locates a pack by built-in name, npm package name, or folder path.
 *
 * Only `package.json`, the theme, and the sounds are read, all plain JSON. Pack code
 * is third-party code, so it never runs in Node.
 *
 * @throws when the pack is missing, or a part of it is not valid.
 */
export async function resolvePack(name: string, cwd = process.cwd()): Promise<PackRef> {
  const packageName = BUILT_IN.has(name) ? `@atogaki/pack-${name}` : name;
  const dir = isPath(name) ? resolve(cwd, name) : (findPackage(packageName, cwd) ?? findPackage(packageName, import.meta.dirname));
  if (!dir || !existsSync(join(dir, "package.json"))) {
    throw new Error(`pack "${name}" not found; install it with npm, or give the path to its folder`);
  }
  const manifest = await readPart(join(dir, "package.json"), (text) => {
    const { name: called, atogaki } = JSON.parse(text) as { name?: unknown; atogaki?: unknown };
    if (typeof called !== "string" || called === "") throw new Error("a pack needs a name");
    if (atogaki === undefined) throw new Error(`${called} is not an Atogaki pack: there is no "atogaki" in it`);
    return { name: called, ...parsePackManifest(atogaki) };
  });
  const entry = manifest.entry && join(dir, manifest.entry);
  if (entry && !existsSync(entry)) throw new Error(`${entry} not found, which package.json names as the entry of ${manifest.name}`);
  const theme = manifest.theme ? await readPart(join(dir, manifest.theme), parseTheme) : undefined;
  const sounds = manifest.sounds ? await readPart(join(dir, manifest.sounds), parseSounds) : undefined;
  return {
    id: BUILT_IN.has(name) ? name : manifest.name,
    dir,
    animations: manifest.animations,
    ...(entry ? { entry } : {}),
    ...(theme ? { theme } : {}),
    ...(sounds ? { sounds } : {}),
  };
}

/** The animations of the given packs, or of every built-in one, by action. */
export async function listAnimations(names: string[], cwd?: string): Promise<{ pack: string; animations: Record<string, string[]> }[]> {
  const refs = await Promise.all((names.length > 0 ? names : [...BUILT_IN]).map((name) => resolvePack(name, cwd)));
  return refs.map(({ id, animations }) => ({ pack: id, animations }));
}

/** Whether an animation is one that a pattern means: its id, or `pack/*`. */
export const matches = (id: string, pattern: string): boolean => (pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern);

/**
 * Checks a storyboard's choice of animations against the packs it uses, so
 * that a typing mistake is not mistaken for a quiet film.
 * @throws naming the first pattern that matches nothing.
 */
export function checkPatterns(patterns: string[], packs: PackRef[]): void {
  if (packs.some((pack) => Object.keys(pack.animations).length === 0)) return;
  const ids = packs.flatMap((pack) => Object.values(pack.animations).flatMap((names) => names.map((name) => `${pack.id}/${name}`)));
  for (const pattern of patterns) {
    const bare = pattern.replace(/^!/, "");
    if (ids.some((id) => matches(id, bare))) continue;
    throw new Error(`no animation matches "${pattern}" in ${packs.map((pack) => pack.id).join(", ")}; see \`atogaki animations\``);
  }
}

/**
 * Picks the theme for a video: the one asked for, else the main pack's own,
 * else the default. A name is looked for among the packs in use, then the
 * built-in themes, and then as any other pack that has a theme. It can also be
 * the path of a pack or of a theme's JSON file.
 * @throws when there is no such theme, or it is not valid.
 */
export async function resolveTheme(name: string | undefined, packs: PackRef[], cwd = process.cwd()): Promise<ThemeRef> {
  const own = (pack: PackRef | undefined): ThemeRef | undefined => pack?.theme && { theme: pack.theme, dir: pack.dir };
  const builtIn = (id: string): ThemeRef | undefined => (Object.hasOwn(THEMES, id) ? { theme: THEMES[id] as Theme, dir: import.meta.dirname } : undefined);
  if (!name) return own(packs[0]) ?? (builtIn("dawn") as ThemeRef);
  if (isPath(name) && name.endsWith(".json")) {
    const file = resolve(cwd, name);
    return { theme: await readPart(file, parseTheme), dir: dirname(file) };
  }
  const known = own(packs.find((pack) => pack.theme?.id === name)) ?? builtIn(name);
  if (known) return known;
  if (!isPath(name) && !BUILT_IN.has(name) && !findPackage(name, cwd)) {
    throw new Error(`unknown theme "${name}"; try ${[...Object.keys(THEMES), "arcade", "blueprint", "terminal"].join(", ")}, or the path of a theme or a pack`);
  }
  const theme = own(await resolvePack(name, cwd));
  if (!theme) throw new Error(`the pack "${name}" has no theme of its own`);
  return theme;
}

/**
 * Resolves a font or recording: a path from the folder of the pack or theme
 * that names it, or an npm path, looked for from there first and from this
 * package second.
 */
export function filePath(file: string, dir: string): string {
  const local = join(dir, file);
  if (existsSync(local)) return local;
  const parts = file.split("/");
  const packageName = parts.splice(0, file.startsWith("@") ? 2 : 1).join("/");
  for (const from of file.startsWith(".") ? [] : [dir, import.meta.dirname]) {
    const found = findPackage(packageName, from);
    const path = found && join(found, ...parts);
    if (path && existsSync(path)) return path;
  }
  throw new Error(`file ${file} not found, neither in ${dir} nor in an installed package`);
}

/** Folder of a package this one depends on. */
export function packageDir(name: string): string {
  const dir = findPackage(name, import.meta.dirname);
  if (!dir) throw new Error(`${name} is not installed; run npm install`);
  return dir;
}

