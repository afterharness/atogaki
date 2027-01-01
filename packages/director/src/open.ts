import { OPEN_SECONDS, type Step, type Storyboard } from "@atogaki/schema";
import { CHECKS } from "./scope.js";

/**
 * What a person can ask for: no cold open, any opening, or one by its id. A
 * storyboard has the moment that is shown as well, which Atogaki finds.
 */
export const NO_OPEN = "none";
export const ANY_OPEN = "any";

/**
 * Finds the moment worth opening with: the failure that the turning point
 * is about, or else the last one that the film gets past. Without any, it is
 * the turning point itself, and without that the result.
 *
 * A failure that never passes is not one of them. The film ends with it, and
 * an opening should raise a question that the film answers.
 */
export function momentOf(steps: Step[]): Step {
  const turning = steps.findIndex(({ spotlight }) => spotlight);
  const failures = steps.flatMap((step, at) => {
    if (step.action !== "run" || step.data.ok || !CHECKS.has(step.data.class)) return [];
    const isOver = steps.slice(at + 1).some((later) => later.action === "run" && later.data.ok && later.data.class === step.data.class && later.agent === step.agent);
    return isOver ? [{ step, at }] : [];
  });
  const before = failures.findLast(({ at }) => at < turning) ?? failures.at(-1);
  return before?.step ?? steps[turning] ?? (steps.at(-1) as Step);
}

/**
 * Gives a storyboard the cold open that someone asked for, or takes it away.
 * One that it has already keeps its moment and its length.
 */
export function withOpen(board: Storyboard, choice: string): Storyboard {
  const { open, ...rest } = board;
  if (choice === NO_OPEN) return rest;
  const { seconds, step } = open ?? { seconds: OPEN_SECONDS, step: momentOf(board.steps).id };
  return { ...rest, open: { seconds, step, ...(choice === ANY_OPEN ? {} : { animation: choice }) } };
}

/** The choice that leads to what a storyboard has. */
export const openOf = ({ open }: Pick<Storyboard, "open">): string => (open ? (open.animation ?? ANY_OPEN) : NO_OPEN);
