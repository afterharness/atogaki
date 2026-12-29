import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { locate } from "@ekonte/render";
import { Storyboard } from "@ekonte/schema";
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
}

/** Contents of a repo's `.ekonte/policy.json`. */
interface RepoFile {
  policy?: Level;
  blocklist?: string[];
}

/** Contents of the user's `~/.ekonte/config.json`. */
export interface UserConfig {
  /** Accounts that count as the user's own: `name` or `github.com/name`. */
  accounts?: string[];
  /** A floor for every repo. It can only make things stricter. */
  policy?: Level;
  blocklist?: string[];
  /** How new storyboards look, unless flags say otherwise. */
  style?: Style;
}

/** The parts of a storyboard that decide its look. */
export type Style = Pick<Storyboard, "pack" | "with" | "animations" | "theme">;

const exec = promisify(execFile);

/** Output of a git command, or an empty string when it fails. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  return exec("git", ["-C", cwd, ...args]).then(({ stdout }) => stdout.trim(), () => "");
}

/** Ekonte's own folder; `EKONTE_HOME` moves it. */
export const home = () => process.env.EKONTE_HOME ?? join(homedir(), ".ekonte");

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
  const result = Storyboard.pick({ pack: true, with: true, animations: true, theme: true }).partial().strict().safeParse(style);
  if (!result.success) throw new Error(`${file}: "style" is not valid\n${z.prettifyError(result.error)}`);
  const { pack, with: joining, theme, animations } = result.data;
  return {
    ...(pack ? { pack: locate(pack, home()) } : {}),
    ...(joining ? { with: joining.map((name) => locate(name, home())) } : {}),
    ...(theme ? { theme: locate(theme, home()) } : {}),
    ...(animations ? { animations } : {}),
  };
}

/** Splits a git remote URL into host and owner. */
export function parseRemote(url: string): { host: string; owner: string } | null {
  const match = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^:/]+)(?::\d+(?=\/))?[:/]+([^/]+)\/.+$/i.exec(url.trim());
  return match ? { host: (match[1] as string).toLowerCase(), owner: (match[2] as string).toLowerCase() } : null;
}

/** Accounts signed in to the GitHub CLI, read from its config without running it. */
async function ghAccounts(): Promise<string[]> {
  const dir = process.env.GH_CONFIG_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "gh");
  const text = await readFile(join(dir, "hosts.yml"), "utf8").catch(() => "");
  let host = "";
  const accounts: string[] = [];
  for (const line of text.split("\n")) {
    host = /^(\S+):\s*$/.exec(line)?.[1] ?? host;
    const user = /^\s+user:\s*(\S+)\s*$/.exec(line)?.[1];
    if (user) accounts.push(`${host}/${user}`);
  }
  return accounts;
}

const stricter = (a: Level, b: Level): Level => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);

/** The policy file for a directory: the nearest one, up to the repo's root. */
async function findRepoFile(cwd: string, root: string): Promise<RepoFile | null> {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const file = await readSettings<RepoFile>(join(dir, ".ekonte", "policy.json"));
    if (file) return file;
    if (dir === root || dir === dirname(dir) || root === "") return null;
  }
}

/**
 * Decides what a video about work in `cwd` may show.
 *
 * The repo sets its limit. The user's settings can tighten it but never
 * loosen it. Without a policy file, a repo is public only when every remote
 * belongs to one of the user's own accounts. Anything else, including no repo
 * or no remote at all, is abstract.
 */
export async function policyFor(cwd: string | undefined): Promise<Policy> {
  const user = (await readSettings<UserConfig>(join(home(), "config.json"))) ?? {};
  const root = cwd ? await git(cwd, "rev-parse", "--show-toplevel") : "";
  const file = cwd ? await findRepoFile(cwd, root) : null;
  const names = cwd ? [await git(cwd, "config", "user.name"), await git(cwd, "config", "user.email")] : [];
  const blocklist = [...(file?.blocklist ?? []), ...(user.blocklist ?? []), ...names].filter(Boolean);

  let level: Level;
  let reason: string;
  if (file?.policy) {
    level = file.policy;
    reason = "set by the repo's .ekonte/policy.json";
  } else {
    const urls = cwd ? (await git(cwd, "config", "--get-regexp", "^remote\\..*\\.url$")).split("\n").filter(Boolean) : [];
    const accounts = [...(user.accounts ?? []), ...(await ghAccounts())].map((name) => name.toLowerCase());
    const own = urls.map((line) => {
      const remote = parseRemote(line.replace(/^\S+\s+/, ""));
      return remote !== null && (accounts.includes(remote.owner) || accounts.includes(`${remote.host}/${remote.owner}`));
    });
    const isOwn = own.length > 0 && own.every(Boolean);
    level = isOwn ? "public" : "abstract";
    reason = isOwn
      ? "the repo belongs to your own account"
      : urls.length > 0
        ? "the repo has no policy file and a remote outside your own accounts"
        : "there is no policy file and no remote to tell who owns this code";
  }
  if (user.policy && stricter(level, user.policy) !== level) {
    level = user.policy;
    reason = "set by your own ~/.ekonte/config.json";
  }
  return { level, reason, blocklist };
}
