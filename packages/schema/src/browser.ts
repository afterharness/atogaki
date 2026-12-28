import type { Storyboard } from "./storyboard.js";

export type * from "./event.js";
export type * from "./storyboard.js";

/** When a step plays, in seconds. */
export interface Slot {
  start: number;
  end: number;
}

/**
 * Lays the steps out in time.
 *
 * Each agent does one thing after another, and agents work side by side:
 * a step starts as soon as its own agent is free, but never before the step
 * listed above it has started. Commits and the ending wait for everyone.
 *
 * This module is the part of the package that runs in the rendered page: it
 * has no validation, and so no dependencies.
 */
export function schedule(board: Storyboard): Slot[] {
  const free = new Map<string, number>();
  let previous = 0;
  let latest = 0;
  return board.steps.map((step) => {
    const waits = step.action === "commit" || step.action === "end" || step.action === "prompt";
    const start = waits ? latest : Math.max(previous, free.get(step.agent) ?? latest);
    const end = start + step.seconds;
    free.set(step.agent, end);
    if (step.action === "spawn") for (const agent of step.data.agents) free.set(agent.id, end);
    previous = start;
    latest = Math.max(latest, end);
    return { start, end };
  });
}

/** Total running time in seconds. */
export const duration = (board: Storyboard): number =>
  Math.round(Math.max(...schedule(board).map((slot) => slot.end)) * 1000) / 1000;
