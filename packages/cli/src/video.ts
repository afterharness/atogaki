import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { hasBlockedName } from "@atogaki/adapters";
import { ANY_OPEN, NO_OPEN, toAbstract, withOpen } from "@atogaki/director";
import type { Reel } from "@atogaki/library";
import { castOf, compose, highlight, locate, openingIds, pictures, render, resolvePack, sheet } from "@atogaki/render";
import { duration, harnessName, onScreenText, schedule, type Size, type Storyboard } from "@atogaki/schema";
import { recordReel } from "./library.js";
import type { Output, Rendered } from "./output.js";
import { policyFor, type Style } from "./policy.js";
import type { Opened } from "./sessions.js";
import { fileName, type Format } from "./setup.js";
import { isApproved, keepEdits, nameOf, openProject, projects, type Project } from "./store.js";

/**
 * The steps from a storyboard to its video, for whoever asks for them. Nothing
 * here writes to the terminal or asks a question: what a person should know
 * about goes to a `Note`, and the caller decides how to pass it on.
 */
export type Note = (text: string) => void;

/**
 * Puts another look on top of what a storyboard says. Parts that are missing
 * stay as they are. Paths become absolute, because a storyboard is often
 * rendered from another folder.
 */
export function restyle<T extends Partial<Omit<Style, "open">>>(board: T, { pack, theme, with: joining, animations }: Partial<Style>): T {
  return {
    ...board,
    ...(pack ? { pack: locate(pack) } : {}),
    ...(theme ? { theme: locate(theme) } : {}),
    ...(joining?.length ? { with: joining.map((name) => locate(name)) } : {}),
    ...(animations?.length ? { animations } : {}),
  };
}

/** One style on top of another, with the choice of a cold open too. */
export const onTop = (style: Partial<Style>, over: Partial<Style>): Partial<Style> => ({ ...restyle(style, over), ...(over.open === undefined ? {} : { open: over.open }) });

/** Gives a storyboard another look, and the cold open that goes with it. */
export function dress(board: Storyboard, style: Partial<Style>): Storyboard {
  const next = restyle(board, style);
  return style.open === undefined ? next : withOpen(next, style.open);
}

/**
 * Makes sure that a cold open someone just named is there, so that a typing
 * mistake does not end up as another one.
 * @throws naming those that there are.
 */
export async function checkOpen(name: string | undefined, { pack, with: joining = [] }: Pick<Style, "pack" | "with">): Promise<void> {
  if (name === undefined || name === ANY_OPEN || name === NO_OPEN) return;
  const [main, core, ...others] = await Promise.all([pack, "core", ...joining].map((item) => resolvePack(item)));
  if (!main || !core) return;
  const { packs } = castOf(main, others, core);
  const ids = packs.flatMap(openingIds);
  if (ids.includes(name)) return;
  throw new Error(`there is no cold open "${name}" in ${packs.map(({ id }) => id).join(", ")}; there are ${ids.join(", ")}. For one of another pack, let that pack join in`);
}

/**
 * Applies the repo's current policy to a storyboard about to be shown. This
 * runs again at render time because the storyboard may have been edited, or
 * the policy changed, since it was planned.
 * @throws when the policy forbids videos.
 */
export async function applyPolicy(project: Project, onNote: Note, abstract = false): Promise<Storyboard> {
  const policy = await policyFor(project.cwd);
  if (policy.level === "deny") throw new Error(`videos are not allowed here: ${policy.reason}`);
  const mustHide = abstract || policy.level === "abstract" || project.board.mode === "abstract";
  if (!abstract && policy.level === "abstract") onNote(`Abstract mode: ${policy.reason}`);
  else if (!abstract && mustHide) onNote("This storyboard was planned in abstract mode, so its text is gone. To show the text, plan the session again.");
  return mustHide ? toAbstract(project.board) : project.board;
}

/** Opens a storyboard and saves what was edited in it. Checking a storyboard still works when that does not. */
export async function openEdited(target: string | undefined, onNote: Note): Promise<Project> {
  const project = await openProject(target);
  await keepEdits(project).catch((error: Error) => onNote(`This storyboard could not be added to its history: ${error.message}`));
  return project;
}

/**
 * Makes sure that no name on the blocklist gets into a video. Redaction takes
 * them out when a session is planned, but a name can be added to the list
 * after that, and older versions of a storyboard can be brought back.
 * @param cwd the folder of the session, whose policy may name more.
 * @throws naming the step, though not the name.
 */
export async function checkNames(board: Storyboard, cwd: string | undefined): Promise<void> {
  const { blocklist } = await policyFor(cwd);
  // The credit always names the harness, whatever is on the list.
  const own = onScreenText(board).filter(({ text }) => text !== harnessName(board.source.harness));
  const found = own.find(({ text }) => hasBlockedName(text, blocklist));
  if (found) throw new Error(`a name on your blocklist is in this storyboard, at ${found.step}; plan the session again, which leaves it out, or take it out yourself`);
}

/**
 * What the person should know about a storyboard that was just planned.
 * @param abstract they asked for abstract mode themselves, and need not be told.
 */
export function planNotes({ ref, policy }: Opened, { board, invalid }: Project & { invalid?: string }, abstract = false): string[] {
  return [
    ...(invalid ? [`The storyboard that was here before is not a valid one, so it was set aside: ${invalid}`] : []),
    ...(board.mode === "abstract" && !abstract ? [`Abstract mode: ${policy.reason}`] : []),
    ...(policy.isLost && board.mode === "public" ? [`The folder of this session is gone, so Atogaki could not check it for a policy: ${ref.cwd}`] : []),
    ...(ref.cwd === undefined && board.mode === "public" ? ["This session does not say which folder it ran in, so Atogaki could not check it for a policy"] : []),
  ];
}

/** How to render, once the options or the form have said so. */
export interface RenderSettings {
  size: Size;
  format: Format;
  /** Named after the title when it is left out. */
  output?: string | undefined;
  fps?: number | undefined;
  mute?: boolean | undefined;
  draft?: boolean | undefined;
  docker?: boolean | undefined;
  /** Stops the render, and leaves nothing of it. */
  signal?: AbortSignal | undefined;
}

/** Hears about a video while it is made. */
export type Listener = Pick<Output, "note" | "progress" | "rendered">;

/** @throws when the text of a storyboard is not approved. Whatever draws one calls this itself, so that no caller can forget to. */
async function checkApproval(board: Storyboard): Promise<void> {
  if (!(await isApproved(board))) throw new Error("the text on screen has to be approved before anything is rendered");
}

/** A folder to draw in that nothing else uses, as one process may do several things at once. */
const workFolder = (project: Project) => join(project.dir, `composition-${randomUUID()}`);

/** Saves a storyboard as it was drawn, and what it was drawn from. */
async function keepRendered(project: Project, board: Storyboard): Promise<Reel["storyboard"]> {
  const { number: from } = await keepEdits(project);
  const { number: version } = await projects().save(nameOf(project), board, "rendered", from);
  return { project: nameOf(project), version };
}

/**
 * Renders a storyboard as it is, and adds the video to the library. A video
 * that could not be kept there is still a good one, so that is only a note.
 *
 * @param board the storyboard as it is to be drawn: styled, and with its
 * policy applied.
 * @throws when its text is not approved. Nothing is written then.
 */
export async function renderVideo(project: Project, board: Storyboard, settings: RenderSettings, listener: Listener): Promise<Rendered> {
  await checkApproval(board);
  const { size, format, fps, signal } = settings;
  const file = settings.output ?? resolve(fileName(board.title, size, format));
  const dir = workFolder(project);
  let started: number;
  try {
    await compose(board, {
      size,
      dir,
      onNote: listener.note,
      ...(fps ? { fps } : {}),
      ...(settings.mute || format === "gif" ? { mute: true } : {}),
    });
    signal?.throwIfAborted();
    started = performance.now();
    await listener.progress((onProgress) =>
      render(dir, {
        output: file,
        format,
        ...(fps ? { fps } : {}),
        ...(settings.draft ? { quality: "draft" as const } : {}),
        ...(settings.docker ? { docker: true } : {}),
        onProgress,
        signal,
      }),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const video = { file, seconds: duration(board), took: performance.now() - started };
  listener.rendered(video);
  const storyboard = await keepRendered(project, board).catch((error: Error) => {
    listener.note(`The video is fine, but its storyboard could not be kept: ${error.message}`);
    return undefined;
  });
  await recordReel(board, file, storyboard).catch((error: Error) => listener.note(`The video is fine, but it could not be added to the library: ${error.message}`));
  return video;
}

/** Most pictures on one sheet. With more, each would be too small to tell anything. */
const MOST_FRAMES = 24;

/** Pictures of a film on one sheet, row by row. */
export interface Frames {
  jpeg: Buffer;
  columns: number;
  frames: { step: string; second: number }[];
}

/** Takes as many items as there is room for, spread over all of them, with the first and the last. */
const spread = <T>(items: T[], room: number): T[] =>
  items.length <= room ? items : Array.from({ length: room }, (_, index) => items[Math.round((index * (items.length - 1)) / (room - 1))] as T);

/**
 * Draws one picture of the cold open and of every step, at its best moment. Of a long film, it
 * draws as many as fit on a sheet.
 * @param board the storyboard as it is to be drawn: styled, and with its
 * policy applied.
 * @param options.steps ids of the steps to draw, instead of all. The cold open is "open".
 * @throws when its text is not approved, or there is no such step.
 */
export async function takeFrames(project: Project, board: Storyboard, { size, steps = [], signal }: { size: Size; steps?: string[] | undefined; signal?: AbortSignal | undefined }, onNote: Note): Promise<Frames> {
  await checkApproval(board);
  const all = [
    ...(board.open ? [{ step: "open", second: highlight({ start: 0, end: board.open.seconds }) }] : []),
    ...schedule(board).map((slot, index) => ({ step: board.steps[index]?.id as string, second: highlight(slot) })),
  ];
  const missing = steps.find((id) => !all.some(({ step }) => step === id));
  if (missing) throw new Error(`there is no step ${missing}`);
  const frames = spread(steps.length > 0 ? all.filter(({ step }) => steps.includes(step)) : all, MOST_FRAMES);
  const dir = workFolder(project);
  try {
    await compose(board, { size, dir, mute: true, onNote });
    const { files } = await pictures(dir, [...new Set(frames.map(({ second }) => second))], signal);
    const paths = frames.map(({ step, second }) => {
      const path = files.get(second);
      if (!path) throw new Error(`could not capture a frame of ${step}`);
      return path;
    });
    const columns = Math.min(paths.length, paths.length > 6 ? 4 : 2);
    const width = (columns === 4 ? 400 : 640) * { "16:9": 1, "1:1": 0.75, "9:16": 0.6 }[size];
    const output = join(dir, "sheet.jpg");
    await sheet(paths, output, { columns, width });
    return { jpeg: await readFile(output), columns, frames };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
