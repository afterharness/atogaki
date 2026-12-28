import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseSounds, type Sounds } from "@ekonte/schema";
import { THEMES, type Theme } from "@ekonte/stage";

/** A pack found on disk. Its code has not been run, only located. */
export interface PackRef {
  id: string;
  /** Browser entry point, bundled into the page. */
  entry: string;
  /** Folder that npm paths in the theme are resolved from. */
  dir: string;
  /** The pack's own theme, if it ships one. */
  theme?: Theme;
  /** How it sounds, if it is not silent. */
  sounds?: Sounds;
  /** Names of its animations by action, as its manifest lists them. */
  animations: Record<string, string[]>;
}

const BUILT_IN = new Set(["core", "arcade", "blueprint", "terminal"]);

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
 * @throws when the pack is missing or does not declare an `ekonte` entry.
 */
export async function resolvePack(name: string, cwd = process.cwd()): Promise<PackRef> {
  const isPath = isAbsolute(name) || name.startsWith(".");
  const packageName = BUILT_IN.has(name) ? `@ekonte/pack-${name}` : name;
  const dir = isPath ? resolve(cwd, name) : (findPackage(packageName, cwd) ?? findPackage(packageName, import.meta.dirname));
  if (!dir || !existsSync(join(dir, "package.json"))) {
    throw new Error(`pack "${name}" not found; install it with npm, or give the path to its folder`);
  }
  const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  const declared = manifest.ekonte as { entry?: string; theme?: string; sounds?: string; animations?: Record<string, string[]> } | undefined;
  if (!declared?.entry) throw new Error(`${manifest.name ?? dir} is not an Ekonte pack: package.json has no "ekonte.entry"`);
  const theme = declared.theme ? (JSON.parse(await readFile(join(dir, declared.theme), "utf8")) as Theme) : undefined;
  const sounds = declared.sounds ? parseSounds(await readFile(join(dir, declared.sounds), "utf8")) : undefined;
  return {
    id: BUILT_IN.has(name) ? name : String(manifest.name),
    entry: join(dir, declared.entry),
    dir,
    animations: declared.animations ?? {},
    ...(theme ? { theme } : {}),
    ...(sounds ? { sounds } : {}),
  };
}

/** The animations of the given packs, or of every built-in one, by action. */
export async function listAnimations(names: string[], cwd?: string): Promise<{ pack: string; animations: Record<string, string[]> }[]> {
  const refs = await Promise.all((names.length > 0 ? names : [...BUILT_IN]).map((name) => resolvePack(name, cwd)));
  return refs.map(({ id, animations }) => ({ pack: id, animations }));
}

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
    if (ids.some((id) => (bare.endsWith("*") ? id.startsWith(bare.slice(0, -1)) : id === bare))) continue;
    throw new Error(`no animation matches "${pattern}" in ${packs.map((pack) => pack.id).join(", ")}; see \`ekonte animations\``);
  }
}

/**
 * Picks the theme for a video: the one asked for, else the pack's own, else
 * the default.
 * @throws when the name is unknown.
 */
export function resolveTheme(name: string | undefined, pack: PackRef): Theme {
  if (!name) return pack.theme ?? (THEMES.dawn as Theme);
  const theme = pack.theme?.id === name ? pack.theme : THEMES[name];
  if (!theme) throw new Error(`unknown theme "${name}"; try ${[...Object.keys(THEMES), pack.theme?.id].filter(Boolean).join(", ")}`);
  return theme;
}

/** Resolves a font or recording that a pack names, from the pack first and this package second. */
export function filePath(file: string, pack: PackRef): string {
  const [scope = "", name = "", ...rest] = file.split("/");
  const isScoped = scope.startsWith("@");
  const packageName = isScoped ? `${scope}/${name}` : scope;
  const inside = isScoped ? rest.join("/") : [name, ...rest].join("/");
  for (const from of [pack.dir, import.meta.dirname]) {
    const local = file.startsWith("./") ? pack.dir : findPackage(packageName, from);
    const path = local && join(local, file.startsWith("./") ? file : inside);
    if (path && existsSync(path)) return path;
  }
  throw new Error(`file ${file} not found`);
}

/** Folder of a package this one depends on. */
export function packageDir(name: string): string {
  const dir = findPackage(name, import.meta.dirname);
  if (!dir) throw new Error(`${name} is not installed; run npm install`);
  return dir;
}

