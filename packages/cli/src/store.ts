import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { home, Projects, type Version } from "@atogaki/library";
import { formatSession, onScreenText, parseStoryboard, type Session, type Storyboard } from "@atogaki/schema";

/** Where a storyboard is, whether or not it is a valid one. */
export interface Place {
  /** Path of `storyboard.json`. */
  file: string;
  /** Folder for its versions, and for compositions. */
  dir: string;
  /** Directory the session ran in; decides the policy at render time too. */
  cwd: string | undefined;
}

/** A storyboard on disk and where its session came from. */
export interface Project extends Place {
  board: Storyboard;
}

const readText = (path: string) => readFile(path, "utf8").catch(() => null);

/** The versions of all storyboards. */
export const projects = () => new Projects(home());

/** The name that a storyboard's versions are kept under. */
export const nameOf = ({ dir }: Place): string => basename(dir);

/**
 * Saves a planned session under `~/.atogaki/sessions` and makes it the current
 * one, so that `preview` and `render` need no argument. A storyboard that is
 * there already becomes a version first, with what was edited by hand.
 * @returns the project, and where the earlier storyboard went if it was not a
 * valid one.
 * @throws when the earlier storyboard cannot be kept. It is still there then.
 */
export async function saveProject(name: string, session: Session, board: Storyboard, cwd: string | undefined): Promise<Project & { invalid?: string }> {
  const project = name.replace(/[^\w.-]/g, "_");
  const dir = projects().dir(project);
  await mkdir(dir, { recursive: true });
  const { invalid } = await projects().keep(project);
  const file = join(dir, "storyboard.json");
  await writeFile(join(dir, "session.jsonl"), formatSession(session));
  await writeFile(file, JSON.stringify(board, null, 2) + "\n");
  await writeFile(join(dir, "source.json"), JSON.stringify({ cwd: cwd ?? null }) + "\n");
  await writeFile(join(home(), "current"), dir);
  await projects().save(project, board, "planned");
  return { file, dir, board, cwd, ...(invalid ? { invalid } : {}) };
}

/**
 * Finds a storyboard by path, by saved session name, or the current one,
 * without reading what is in it.
 * @throws when there is none.
 */
export async function findProject(target: string | undefined, cwd = process.cwd()): Promise<Place> {
  const sessions = resolve(home(), "sessions");
  const candidates: string[] = [];
  if (target) {
    candidates.push(isAbsolute(target) ? target : resolve(cwd, target));
    candidates.push(join(sessions, target, "storyboard.json"));
  } else {
    const current = await readText(join(home(), "current"));
    if (!current) throw new Error("nothing planned yet; run `atogaki plan` first");
    candidates.push(resolve(current.trim(), "storyboard.json"));
  }
  for (const file of candidates) {
    const folder = dirname(file);
    // One that was deleted can be brought back, as long as its versions are there.
    const isKept = folder.startsWith(sessions) && existsSync(join(folder, "versions"));
    if ((await readText(file)) === null && !isKept) continue;
    const source = await readText(join(folder, "source.json"));
    const isSaved = source !== null && folder.startsWith(sessions);
    const key = createHash("sha256").update(file).digest("hex").slice(0, 12);
    return {
      file,
      dir: isSaved ? folder : join(sessions, `file-${key}`),
      cwd: isSaved ? ((JSON.parse(source) as { cwd: string | null }).cwd ?? undefined) : folder,
    };
  }
  throw new Error(`no storyboard at ${candidates[0]}`);
}

/**
 * Opens a storyboard, found as `findProject` does.
 * @throws when there is none, or it is not valid.
 */
export async function openProject(target: string | undefined, cwd = process.cwd()): Promise<Project> {
  const place = await findProject(target, cwd);
  const text = await readText(place.file);
  if (text === null) throw new Error(`no storyboard at ${place.file}; see its versions with: atogaki history ${nameOf(place)}`);
  return { ...place, board: parse(text, place.file) };
}

/** Saves the storyboard as it was opened, if it was edited since the last version. */
export async function keepEdits(project: Project): Promise<Version> {
  if (dirname(project.file) !== project.dir) await projects().linkOutside(nameOf(project), project.file);
  return projects().save(nameOf(project), project.board, "edited");
}

/**
 * Puts a changed storyboard in the place of the one that was opened, and saves
 * it as a version. What was opened has to be saved already; see `keepEdits`.
 */
export async function replaceBoard(project: Project, board: Storyboard): Promise<Version> {
  const version = await projects().save(nameOf(project), board, "edited");
  await writeFile(project.file, JSON.stringify(board, null, 2) + "\n");
  return version;
}

/** @throws naming the file and what is wrong with it. */
function parse(text: string, file: string): Storyboard {
  try {
    return parseStoryboard(text);
  } catch (error) {
    throw new Error(`${file} is not a valid storyboard\n${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Fingerprint of everything a storyboard puts on screen. Any change to the
 * text, by hand or by a model, gives a new one and so needs a new approval;
 * changes to timing or style do not.
 */
export function textHash(board: Storyboard): string {
  const text = onScreenText(board).map((item) => item.text);
  return createHash("sha256").update(JSON.stringify([board.mode, text])).digest("hex").slice(0, 12);
}

const approvals = () => join(home(), "approvals.json");

async function readApprovals(): Promise<Record<string, string>> {
  return JSON.parse((await readText(approvals())) ?? "{}") as Record<string, string>;
}

export async function isApproved(board: Storyboard): Promise<boolean> {
  return textHash(board) in (await readApprovals());
}

export async function approve(board: Storyboard): Promise<void> {
  const known = await readApprovals();
  known[textHash(board)] = new Date().toISOString();
  await mkdir(home(), { recursive: true });
  await writeFile(approvals(), JSON.stringify(known, null, 2) + "\n");
}
