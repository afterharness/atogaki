import { homedir } from "node:os";
import { relative, resolve, sep } from "node:path";
import { realpath, stat } from "node:fs/promises";
import { antigravity, capture, claudeCode, codex, copilot, cursor, grok, opencode, pi, type Adapter, type SessionRef } from "@atogaki/adapters";
import { direct, sliceCommit, toAbstract, type DirectOptions } from "@atogaki/director";
import type { Session, Storyboard } from "@atogaki/schema";
import { git, policyFor, type Policy } from "./policy.js";
import { saveProject } from "./store.js";

/** Every harness Atogaki can read, in the order they are listed. */
export const ADAPTERS: Adapter[] = [claudeCode, codex, opencode, pi, copilot, antigravity, cursor, grok];

/** Sessions from all harnesses, newest first. One broken harness hides nothing else. */
export async function allSessions(): Promise<SessionRef[]> {
  const lists = await Promise.all(ADAPTERS.map((adapter) => adapter.list().catch(() => [])));
  return lists.flat().sort((a, b) => b.updated - a.updated);
}

/**
 * Sessions that ran in a folder or below it, newest first. The home folder and
 * those above it hold everything else, so there only the folder itself counts:
 * asking for sessions there must not turn up those of every project.
 */
export async function sessionsIn(folder: string): Promise<SessionRef[]> {
  const root = await realpath(folder).catch(() => resolve(folder));
  const isInside = (path: string, parent: string) => {
    const way = relative(parent, path);
    return way !== ".." && !way.startsWith(`..${sep}`);
  };
  const isBroad = isInside(homedir(), root);
  return (await allSessions()).filter(({ cwd }) => cwd !== undefined && [root, resolve(folder)].some((parent) => (isBroad ? cwd === parent : isInside(cwd, parent))));
}

/**
 * Finds a session by file path, by id or the start of one, or `latest`,
 * which prefers sessions from the current directory.
 * @throws when nothing matches, or a short id matches several.
 */
export async function findSession(target: string, cwd = process.cwd()): Promise<SessionRef> {
  const path = resolve(cwd, target);
  if (await stat(path).then((info) => info.isFile(), () => false)) {
    for (const adapter of ADAPTERS) {
      const ref = await adapter.open(path).catch(() => null);
      if (ref) return ref;
    }
    throw new Error(`${target} is not a session from ${ADAPTERS.map((adapter) => adapter.name).join(", ")}`);
  }
  const all = await allSessions();
  if (target === "latest") {
    const ref = all.find((item) => item.cwd === cwd) ?? all[0];
    if (!ref) throw new Error("no saved sessions found on this machine");
    return ref;
  }
  const matches = all.filter((ref) => ref.id.startsWith(target));
  if (matches.length > 1) throw new Error(`"${target}" matches ${matches.length} sessions; use more of the id`);
  if (!matches[0]) throw new Error(`no session "${target}"`);
  return matches[0];
}

/** A session that was read, and what may be shown of it. */
export interface Opened {
  ref: SessionRef;
  session: Session;
  policy: Policy;
}

/**
 * Reads a session, already redacted.
 * @throws when the repo's policy forbids videos.
 */
export async function openSession(ref: SessionRef): Promise<Opened> {
  const policy = await policyFor(ref.cwd);
  if (policy.level === "deny") throw new Error(`videos are not allowed for ${ref.cwd}: ${policy.reason}`);
  const adapter = ADAPTERS.find((item) => item.id === ref.harness) as Adapter;
  return { ref, policy, session: await capture(adapter, ref, { home: homedir(), blocklist: policy.blocklist }) };
}

/** What a video is about: a whole session, or the part of it behind one commit. */
export interface Work {
  /** Names the folder that its storyboard is saved in. */
  name: string;
  session: Session;
  commit?: { sha: string; subject: string };
}

export const wholeSession = ({ ref, session }: Opened): Work => ({ name: ref.id, session });

/** @throws when there is no such commit, or the session did not make it. */
export async function commitWork({ ref, session }: Opened, commit: string): Promise<Work> {
  const cwd = ref.cwd ?? process.cwd();
  const [sha, subject] = (await git(cwd, "log", "-1", "--format=%h%x00%s", commit)).split("\0");
  if (!sha || !subject) throw new Error(`no commit "${commit}" in ${cwd}`);
  const times = (await git(cwd, "log", "-200", "--format=%ct", commit)).split("\n").map((seconds) => Number(seconds) * 1000);
  return { name: `${ref.id}-${sha}`, session: sliceCommit(session, subject, { at: times[0] as number, earlier: times.slice(1) }), commit: { sha, subject } };
}

/** More commits than this are too many to choose from by hand. */
const MOST_COMMITS = 50;

/**
 * The commits that can be shown on their own, newest first: those on the
 * current branch that were made while the session was running. Any other can
 * still be asked for with `--commit`.
 */
export async function commitWorks(opened: Opened): Promise<Work[]> {
  const { ref, session } = opened;
  const started = Date.parse(session.header.started ?? "");
  if (!ref.cwd || !Number.isFinite(started)) return [];
  const log = await git(ref.cwd, "log", "-500", "--no-merges", "--format=%h %ct");
  const during = log.split("\n").filter(Boolean).map((line) => line.split(" ") as [string, string]).filter(([, seconds]) => {
    const at = Number(seconds) * 1000;
    // Git keeps whole seconds, so a commit may look up to a second too early.
    return at + 999 >= started && at <= ref.updated + 60_000;
  });
  const works = await Promise.all(during.slice(0, MOST_COMMITS).map(([sha]) =>
    commitWork(opened, sha).then((work) => (draft(work) ? work : null)).catch(() => null)));
  return works.filter((work) => work !== null);
}

/** A storyboard of this work, with its text still in it if it is an abstract one. */
export const draft = ({ session, commit }: Work, options: Omit<DirectOptions, "commit"> = {}): Storyboard =>
  direct(session, { ...options, ...(commit ? { commit } : {}) });

/**
 * Directs a piece of work, and saves the storyboard.
 * @param restyle last changes to the storyboard, before anything is hidden.
 */
export async function planWork({ ref, policy }: Opened, work: Work, options: Omit<DirectOptions, "commit"> = {}, restyle = (board: Storyboard) => board): ReturnType<typeof saveProject> {
  const abstract = options.abstract || policy.level === "abstract";
  const board = restyle(draft(work, { ...options, abstract }));
  return saveProject(work.name, work.session, abstract ? toAbstract(board) : board, ref.cwd);
}
