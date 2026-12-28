import type { Storyboard } from "./storyboard.js";

export type * from "./event.js";
export type * from "./storyboard.js";

/**
 * Total running time in seconds.
 *
 * This module is the part of the package that runs in the rendered page: it
 * has no validation, and so no dependencies.
 */
export function duration(board: Storyboard): number {
  return board.beats.reduce((sum, beat) => sum + beat.seconds, 0);
}

