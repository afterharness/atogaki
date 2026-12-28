import { homedir } from "node:os";
import { resolve } from "node:path";
import { stat } from "node:fs/promises";
import { capture, claudeCode, codex, opencode, pi, type Adapter, type SessionRef } from "@ekonte/adapters";
import { direct, sliceCommit, toAbstract, type DirectOptions } from "@ekonte/director";
import type { Storyboard } from "@ekonte/schema";
import { git, policyFor, type Policy } from "./policy.js";
import { saveProject, type Project } from "./store.js";

/** Every harness Ekonte can read, in the order they are listed. */
export const ADAPTERS: Adapter[] = [claudeCode, codex, opencode, pi];

/** Sessions from all harnesses, newest first. One broken harness hides nothing else. */
export async function allSessions(): Promise<SessionRef[]> {
  const lists = await Promise.all(ADAPTERS.map((adapter) => adapter.list().catch(() => [])));
  return lists.flat().sort((a, b) => b.updated - a.updated);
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

export interface PlanOptions extends Omit<DirectOptions, "commit"> {
  /** Cut only the work behind this commit. */
  sha?: string;
  /** Use abstract mode even where the policy would allow more. */
  abstract?: boolean;
}

/**
 * Captures a session, directs it, and saves the storyboard.
 * @param restyle last changes to the storyboard, before anything is hidden.
 * @throws when the repo's policy forbids videos.
 */
export async function planSession(ref: SessionRef, options: PlanOptions = {}, restyle = (board: Storyboard) => board): Promise<{ project: Project; policy: Policy }> {
  const policy = await policyFor(ref.cwd);
  if (policy.level === "deny") throw new Error(`videos are not allowed for ${ref.cwd}: ${policy.reason}`);
  const adapter = ADAPTERS.find((item) => item.id === ref.harness) as Adapter;
  let session = await capture(adapter, ref, { home: homedir(), blocklist: policy.blocklist });
  let direction: DirectOptions = options;
  let name = ref.id;
  if (options.sha) {
    const [sha, subject] = (await git(ref.cwd ?? process.cwd(), "log", "-1", "--format=%h%x00%s", options.sha)).split("\0");
    if (!sha || !subject) throw new Error(`no commit "${options.sha}" in ${ref.cwd ?? process.cwd()}`);
    const times = (await git(ref.cwd ?? process.cwd(), "log", "-200", "--format=%ct", options.sha)).split("\n").map((seconds) => Number(seconds) * 1000);
    session = sliceCommit(session, subject, { at: times[0] as number, earlier: times.slice(1) });
    direction = { ...options, commit: { sha, subject } };
    name = `${ref.id}-${sha}`;
  }
  const board = restyle(direct(session, direction));
  const shown = options.abstract || policy.level === "abstract" ? toAbstract(board) : board;
  return { project: await saveProject(name, session, shown, ref.cwd), policy };
}
