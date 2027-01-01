import type { StepOf } from "@atogaki/schema";
import type { Moment } from "./moments.js";

/** Characters of new code that stream in per second, at first and once it is clear what is being written. */
const TYPING = 190;
const RUSH = 420;

/** Characters after which the writing speeds up. */
const SETTLED = 300;

/** Longest an edit may take, however much code it shows. */
const LONGEST_EDIT = 5;

/** Seconds for an edit whose code the transcript does not have: just long enough to see the file grow. */
export function quickEdit({ added, removed }: StepOf<"edit">["data"], turning: boolean): number {
  return turning ? 1.8 : Math.min(1.05, 0.5 + 0.09 * Math.log(1 + added + removed));
}

/**
 * Seconds for an edit in abstract mode. The change is a spectacle there and
 * not something to read, and a larger one is worth watching for longer.
 */
export function hiddenEdit({ added, removed }: StepOf<"edit">["data"], turning: boolean): number {
  return turning ? 2.8 : Math.min(2.5, 0.9 + 0.3 * Math.log(1 + added + removed));
}

/**
 * Seconds for an edit whose code is on screen. The more there is, the longer
 * it streams, and a moment is left at the end to take in the result.
 */
export function readableEdit(data: StepOf<"edit">["data"], turning: boolean): number {
  const quick = quickEdit(data, turning);
  if (data.lines.length === 0) return quick;
  const typed = data.lines.reduce((sum, line) => sum + (line.op === "+" ? line.text.trim().length : 0), 0);
  const replaces = data.lines.some((line) => line.op === "-");
  return Math.max(quick, Math.min(LONGEST_EDIT, (turning ? 1.8 : 1.1) + (replaces ? 0.2 : 0) + Math.min(typed, SETTLED) / TYPING + Math.max(0, typed - SETTLED) / RUSH));
}

/** Share of the work on screen that the turning point should get, from the failure to the pass. */
const TURNING = 0.3;

/** The least time in which a look at something can still be followed. Other steps keep their time. */
function shortest({ action, data, seconds }: Moment): number {
  const least = action === "read" ? 0.3 + 0.07 * data.paths.length : action === "search" || action === "web" ? 0.55 : seconds;
  return Math.min(seconds, least);
}

/** The most time that a step of the turning point can fill without seeming to stand still. */
function longest({ action, seconds, spotlight }: Moment): number {
  const most = action === "edit" ? Math.min(LONGEST_EDIT, seconds * (spotlight ? 1.5 : 1.25)) : action === "run" ? 1.2 : seconds;
  return Math.max(seconds, most);
}

/**
 * Lets the turning point breathe: while it has less than its share, steps
 * that only explore hand it some of their time. The film as a whole gets no
 * longer. It can still have less than its share after that, as no step gets
 * too short to follow or so long that it drags.
 *
 * @returns the seconds of each step.
 */
export function paceByAct(steps: Moment[], isTurning: (step: Moment) => boolean, isExploring: (step: Moment) => boolean): number[] {
  const sum = (count: (step: Moment) => number) => steps.reduce((total, step) => total + count(step), 0);
  const room = (step: Moment) => (isTurning(step) ? longest(step) - step.seconds : 0);
  const spare = (step: Moment) => (isExploring(step) && !isTurning(step) ? step.seconds - shortest(step) : 0);
  const [allRoom, allSpare] = [sum(room), sum(spare)];
  const wanted = TURNING * sum((step) => step.seconds) - sum((step) => (isTurning(step) ? step.seconds : 0));
  const moved = Math.min(wanted, allRoom, allSpare);
  if (moved <= 0) return steps.map((step) => step.seconds);
  return steps.map((step) => step.seconds + (moved * room(step)) / allRoom - (moved * spare(step)) / allSpare);
}
