import type { StepOf } from "@atogaki/schema";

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
