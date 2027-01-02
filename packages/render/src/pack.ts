import { existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { listPacks, locatePack } from "@atogaki/packs";
import { parsePackManifest, parseSounds, parseTheme, type Action, type Sounds, type Storyboard } from "@atogaki/schema";
import { allowed, pickOpening, THEMES, type Theme } from "@atogaki/stage";

/** A pack found on disk. Its code has not been run, only located. */
export interface PackRef {
  id: string;
  version?: string;
  /** What it is, in the words of who made it. */
  description?: string;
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
  /** Its cold opens, each with a few words on what it looks like. */
  openings: Record<string, string>;
}

/** A theme and the folder that its fonts are resolved from. */
export interface ThemeRef {
  theme: Theme;
  dir: string;
}

/** The core pack's package. It is a part of Atogaki, since every film falls back on it. */
const CORE = "@atogaki/pack-core";

/** Whether a name is the path of a pack or theme instead of its name. A name has no slash in it, except after an npm scope. */
const isPath = (name: string) => isAbsolute(name) || name.startsWith(".") || (name.includes("/") && !name.startsWith("@"));

/** Makes the path of a pack or theme absolute, so that it works from any folder, and leaves names alone. */
export const locate = (name: string, from = process.cwd()): string => (isPath(name) ? resolve(from, name) : name);

/** Whether a path is inside a folder, once all links on the way are followed. */
export function isInside(path: string, dir: string): boolean {
  const way = relative(realpathSync(dir), realpathSync(path));
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/**
 * Finds a file that a pack names. A pack only gets at what is in its own
 * folder: it may be someone else's, and what it reads can end up in a film.
 * @throws when the file is missing or somewhere else.
 */
function partOf(dir: string, file: string): string {
  const path = resolve(dir, file);
  if (!existsSync(path)) throw new Error(`${path} not found`);
  if (!isInside(path, dir)) throw new Error(`${file} is outside of ${dir}, and a pack can only use files in its own folder`);
  return path;
}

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
 * Finds a pack's folder: the core pack, one that is installed or came with
 * Atogaki, an npm package, or a path. Published packs come before npm, so that
 * a package in the current folder cannot pass for one of them.
 */
async function findPack(name: string, cwd: string): Promise<string | null> {
  if (isPath(name)) return resolve(cwd, name);
  if (name === "core") return packageDir(CORE);
  return (await locatePack(name))?.dir ?? findPackage(name, cwd);
}

/**
 * Locates a pack by its name or the path of its folder.
 *
 * Only `package.json`, the theme, and the sounds are read, all plain JSON. Pack code
 * is third-party code, so it never runs in Node.
 *
 * @throws when the pack is missing, or a part of it is not valid.
 */
export async function resolvePack(name: string, cwd = process.cwd()): Promise<PackRef> {
  const dir = await findPack(name, cwd);
  if (!dir || !existsSync(join(dir, "package.json"))) {
    throw new Error(isPath(name) ? `there is no pack in ${dir}` : `pack "${name}" not found; if it is a published one, get it with: atogaki pack install ${name}`);
  }
  const manifest = await readPart(join(dir, "package.json"), (text) => {
    const { name: called, version, description, atogaki } = JSON.parse(text) as { name?: unknown; version?: unknown; description?: unknown; atogaki?: unknown };
    if (typeof called !== "string" || called === "") throw new Error("a pack needs a name");
    if (atogaki === undefined) throw new Error(`${called} is not an Atogaki pack: there is no "atogaki" in it`);
    return { name: called === CORE ? "core" : called, version, description, ...parsePackManifest(atogaki) };
  });
  const theme = manifest.theme ? await readPart(partOf(dir, manifest.theme), parseTheme) : undefined;
  const sounds = manifest.sounds ? await readPart(partOf(dir, manifest.sounds), parseSounds) : undefined;
  return {
    id: manifest.name,
    dir,
    animations: manifest.animations,
    openings: manifest.openings,
    ...(typeof manifest.version === "string" ? { version: manifest.version } : {}),
    ...(typeof manifest.description === "string" ? { description: manifest.description } : {}),
    ...(manifest.entry ? { entry: partOf(dir, manifest.entry) } : {}),
    ...(theme ? { theme } : {}),
    ...(sounds ? { sounds } : {}),
  };
}

/** Names of all packs that can be used by name, with the core pack first. */
export const packNames = async (): Promise<string[]> => ["core", ...(await listPacks()).map(({ name }) => name)];

/** The animations of the given packs, or of every pack on this computer, by action. */
export async function listAnimations(names: string[], cwd?: string): Promise<{ pack: string; animations: Record<string, string[]> }[]> {
  const refs = await Promise.all((names.length > 0 ? names : await packNames()).map((name) => resolvePack(name, cwd)));
  return refs.map(({ id, animations, openings }) => ({ pack: id, animations: { ...(Object.keys(openings).length > 0 ? { open: Object.keys(openings) } : {}), ...animations } }));
}

/** The packs of a film in the order that decides who goes first, and whether the core pack was asked for or only fills gaps. */
export interface Cast {
  packs: PackRef[];
  coreJoins: boolean;
}

/** The packs in use, without those that have no code. The core stays last, unless it was asked for, or the main pack has nothing to play. */
export function castOf(pack: PackRef, joining: PackRef[], core: PackRef): Cast {
  const packs = [...new Map([pack, ...joining].filter((item) => item.entry && item.entry !== core.entry).map((item) => [item.entry, item])).values(), core];
  return { packs, coreJoins: !pack.entry || pack.entry === core.entry };
}

/** The ids of a pack's cold opens. */
export const openingIds = ({ id, openings }: PackRef): string[] => Object.keys(openings).map((name) => `${id}/${name}`);

/** The cold open that a storyboard gets, by its id, and the pack that it is from. */
export function openingOf(board: Storyboard, { packs, coreJoins }: Cast): { id: string; pack: PackRef } | null {
  const id = pickOpening(board, packs.map((pack) => ({ id: pack.id, openings: Object.keys(pack.openings) })), coreJoins);
  const pack = packs.find((item) => id?.startsWith(`${item.id}/`) && Object.hasOwn(item.openings, id.slice(item.id.length + 1)));
  return id && pack ? { id, pack } : null;
}

/** Tells when the cold open that a storyboard names is not there, so that another one plays. */
export function openingProblems({ open }: Storyboard, { packs }: Cast): string[] {
  const name = open?.animation;
  if (!name || packs.some((pack) => openingIds(pack).includes(name))) return [];
  return [`The storyboard asks for the cold open ${name}, but it is not in ${packs.map((pack) => pack.id).join(", ")}. Another one plays instead.`];
}

/** An animation of a pack in use, and whether a storyboard's patterns let it play. */
export interface Playable {
  id: string;
  action: Action;
  plays: boolean;
}

/** Every animation of these packs, by the same rules that the film goes by. */
export function playable(patterns: string[], packs: PackRef[]): Playable[] {
  const all = packs.flatMap((pack) => Object.entries(pack.animations).flatMap(([action, names]) => names.map((name) => ({ id: `${pack.id}/${name}`, handles: action as Action }))));
  return all.map((item) => ({ id: item.id, action: item.handles, plays: allowed(item, patterns, all) }));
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
 * Tells which animations that steps ask for will be passed over, as far as the
 * manifests of the packs can tell. Whether an animation has enough time and
 * something to show is only known once its code runs, in the page.
 */
export function pinProblems(board: Storyboard, packs: PackRef[]): string[] {
  return board.steps.flatMap(({ id, action, animation }) => {
    if (!animation) return [];
    const actions = packs.flatMap((pack) => Object.entries(pack.animations).filter(([, names]) => names.some((name) => `${pack.id}/${name}` === animation)).map(([key]) => key));
    if (actions.includes(action)) return [];
    // A pack need not list its animations, and then its manifest says nothing about them.
    if (packs.some((pack) => animation.startsWith(`${pack.id}/`) && Object.keys(pack.animations).length === 0)) return [];
    const reason = actions.length > 0 ? `it is for ${actions.join(" and ")}, and this is ${action}` : `it is not in ${packs.map((pack) => pack.id).join(", ")}`;
    return [`Step ${id} asks for the animation ${animation}, but ${reason}. Another one plays instead.`];
  });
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
  if (!(await findPack(name, cwd))) {
    const known = (await listPacks()).map((pack) => pack.name);
    throw new Error(`unknown theme "${name}"; try ${[...Object.keys(THEMES), ...known].join(", ")}, or the path of a theme or a pack`);
  }
  const theme = own(await resolvePack(name, cwd));
  if (!theme) throw new Error(`the pack "${name}" has no theme of its own`);
  return theme;
}

/**
 * Resolves a font or recording: a path in the folder of the pack or theme
 * that names it, or an npm path, looked for from there first and from this
 * package second.
 * @throws when it is missing, or outside of both.
 */
export function filePath(file: string, dir: string): string {
  if (existsSync(resolve(dir, file))) return partOf(dir, file);
  const parts = file.split("/");
  const packageName = parts.splice(0, file.startsWith("@") ? 2 : 1).join("/");
  for (const from of file.startsWith(".") || isAbsolute(file) ? [] : [dir, import.meta.dirname]) {
    const found = findPackage(packageName, from);
    const path = found && join(found, ...parts);
    if (path && existsSync(path) && isInside(path, found)) return path;
  }
  throw new Error(`file ${file} not found, neither in ${dir} nor in an installed package`);
}

/** Folder of a package this one depends on. */
export function packageDir(name: string): string {
  const dir = findPackage(name, import.meta.dirname);
  if (!dir) throw new Error(`${name} is not installed; run npm install`);
  return dir;
}

