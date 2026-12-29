import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { home } from "@atogaki/library";
import { formatSession, onScreenText, parseStoryboard, type Session, type Storyboard } from "@atogaki/schema";

/** A storyboard on disk and where its session came from. */
export interface Project {
  /** Path of `storyboard.json`. */
  file: string;
  /** Scratch folder for compositions. */
  dir: string;
  board: Storyboard;
  /** Directory the session ran in; decides the policy at render time too. */
  cwd: string | undefined;
}

const readText = (path: string) => readFile(path, "utf8").catch(() => null);

/**
 * Saves a planned session under `~/.atogaki/sessions` and makes it the current
 * one, so that `preview` and `render` need no argument.
 */
export async function saveProject(name: string, session: Session, board: Storyboard, cwd: string | undefined): Promise<Project> {
  const dir = join(home(), "sessions", name.replace(/[^\w.-]/g, "_"));
  await mkdir(dir, { recursive: true });
  const file = join(dir, "storyboard.json");
  await writeFile(join(dir, "session.jsonl"), formatSession(session));
  await writeFile(file, JSON.stringify(board, null, 2) + "\n");
  await writeFile(join(dir, "source.json"), JSON.stringify({ cwd: cwd ?? null }) + "\n");
  await writeFile(join(home(), "current"), dir);
  return { file, dir, board, cwd };
}

/**
 * Opens a storyboard by path, by saved session name, or the current one.
 * @throws when there is none, or it is not valid.
 */
export async function openProject(target: string | undefined, cwd = process.cwd()): Promise<Project> {
  const candidates: string[] = [];
  if (target) {
    candidates.push(isAbsolute(target) ? target : resolve(cwd, target));
    candidates.push(join(home(), "sessions", target, "storyboard.json"));
  } else {
    const current = await readText(join(home(), "current"));
    if (!current) throw new Error("nothing planned yet; run `atogaki plan` first");
    candidates.push(join(current.trim(), "storyboard.json"));
  }
  for (const file of candidates) {
    const text = await readText(file);
    if (text === null) continue;
    const folder = dirname(file);
    const source = await readText(join(folder, "source.json"));
    const isSaved = source !== null && folder.startsWith(join(home(), "sessions"));
    const key = createHash("sha256").update(file).digest("hex").slice(0, 12);
    return {
      file,
      dir: isSaved ? folder : join(home(), "sessions", `file-${key}`),
      board: parse(text, file),
      cwd: isSaved ? ((JSON.parse(source) as { cwd: string | null }).cwd ?? undefined) : folder,
    };
  }
  throw new Error(`no storyboard at ${candidates[0]}`);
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
