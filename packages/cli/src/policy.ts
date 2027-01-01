import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { home } from "@atogaki/library";
import { locate } from "@atogaki/render";
import { Storyboard } from "@atogaki/schema";
import { z } from "zod";

/** How much of a repo may be shown, from least to most strict. */
export type Level = "public" | "abstract" | "deny";

const LEVELS: Level[] = ["public", "abstract", "deny"];

export interface Policy {
  level: Level;
  /** Why this level applies, in words for the user. */
  reason: string;
  /** Names that must never appear, from the repo and the user together. */
  blocklist: string[];
  /** The folder of the session is gone, and any policy the repo had went with it. */
  isLost?: boolean;
}

/** Contents of a repo's `.atogaki/policy.json`. */
interface RepoFile {
  policy?: Level;
  blocklist?: string[];
}

/** Contents of the user's `~/.atogaki/config.json`. */
export interface UserConfig {
  /** A floor for every repo. It can only make things stricter. */
  policy?: Level;
  blocklist?: string[];
  /** How new storyboards look, unless flags say otherwise. */
  style?: Style;
}

/**
 * The parts of a storyboard that decide its look. The cold open is only a
 * choice here, "any", "none", or the id of one, as the moment that it shows
 * is different for every session.
 */
export type Style = Pick<Storyboard, "pack" | "with" | "animations" | "theme"> & { open?: string | undefined };

const exec = promisify(execFile);

/** Output of a git command, or an empty string when it fails. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  return exec("git", ["-C", cwd, ...args]).then(({ stdout }) => stdout.trim(), () => "");
}

/**
 * Reads a JSON settings file; null when it does not exist.
 * @throws when it exists but is broken. A policy that cannot be read must
 * stop the program, not quietly count as permission.
 */
async function readSettings<T extends { policy?: Level }>(path: string): Promise<T | null> {
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });
  if (text === null) return null;
  let value: T;
  try {
    value = JSON.parse(text) as T;
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  if (value.policy !== undefined && !LEVELS.includes(value.policy)) {
    throw new Error(`${path}: "policy" must be public, abstract, or deny`);
  }
  return value;
}

/**
 * The user's own default look. Parts that are missing stay as they are, and
 * paths start from the folder of the settings file.
 * @throws when a part has the wrong type.
 */
export async function savedStyle(): Promise<Partial<Style>> {
  const file = join(home(), "config.json");
  const style = (await readSettings<UserConfig>(file))?.style ?? {};
  const result = Storyboard.pick({ pack: true, with: true, animations: true, theme: true }).partial().extend({ open: z.string().min(1).optional() }).strict().safeParse(style);
  if (!result.success) throw new Error(`${file}: "style" is not valid\n${z.prettifyError(result.error)}`);
  const { pack, with: joining, theme, animations, open } = result.data;
  return {
    ...(pack ? { pack: locate(pack, home()) } : {}),
    ...(joining ? { with: joining.map((name) => locate(name, home())) } : {}),
    ...(theme ? { theme: locate(theme, home()) } : {}),
    ...(animations ? { animations } : {}),
    ...(open ? { open } : {}),
  };
}

const stricter = (a: Level, b: Level): Level => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);

/** The policy file for a directory, and its path: the nearest one, up to the repo's root. */
async function findRepoFile(cwd: string, root: string): Promise<{ path: string; file: RepoFile } | null> {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const path = join(dir, ".atogaki", "policy.json");
    const file = await readSettings<RepoFile>(path);
    if (file) return { path, file };
    if (dir === root || dir === dirname(dir) || root === "") return null;
  }
}

/** The directory itself, or the nearest one above it that still exists. */
async function nearestFolder(path: string): Promise<string> {
  for (let dir = path; ; dir = dirname(dir)) {
    if (dir === dirname(dir) || (await stat(dir).then((info) => info.isDirectory(), () => false))) return dir;
  }
}

/**
 * Decides what a video about work in `cwd` may show.
 *
 * Everything, unless someone asked for less: the repo sets its limit in a
 * policy file, and the user's settings can tighten it but never loosen it.
 * Who owns the repo makes no difference. Redaction, and the approval of all
 * text before a render, apply at every level.
 *
 * Sessions often outlive their folder, such as a worktree. The nearest folder
 * that is left then has the say, as the repo may still be there. The user's
 * git name is always on the blocklist, wherever the session ran.
 */
export async function policyFor(cwd: string | undefined): Promise<Policy> {
  const config = join(home(), "config.json");
  const user = (await readSettings<UserConfig>(config)) ?? {};
  const folder = cwd ? await nearestFolder(cwd) : undefined;
  const found = folder ? await findRepoFile(folder, await git(folder, "rev-parse", "--show-toplevel")) : null;
  const place = folder ?? homedir();
  const names = [await git(place, "config", "user.name"), await git(place, "config", "user.email")];
  const blocklist = [...(found?.file.blocklist ?? []), ...(user.blocklist ?? []), ...names].filter(Boolean);

  let level: Level = found?.file.policy ?? "public";
  let reason = found?.file.policy ? `set by ${found.path}` : "no policy says otherwise";
  if (user.policy && stricter(level, user.policy) !== level) {
    level = user.policy;
    reason = `set by ${config}`;
  }
  return { level, reason, blocklist, ...(folder !== cwd && !found ? { isLost: true } : {}) };
}
