import type { Action, Step, Storyboard } from "@atogaki/schema/browser";
import { report } from "./inspect.js";
import type { Animation } from "./scene.js";
import { fits } from "./select.js";

/** What a pack test needs to play every animation once, however rarely it would be chosen. */
export interface Casting {
  /** The id of the animation for each step, or an empty string for none. */
  ids: string[];
  /** More data for steps of each kind, for animations that the step's own does not suit. */
  data: Partial<Record<Action, Step["data"][]>>;
  /** The same with all text hidden, for animations that only play in abstract mode. */
  hidden?: Partial<Record<Action, Step["data"][]>>;
}

/** Reports a condition that no step can ever meet, as it would keep an animation from playing without a word. */
function checkCondition(animation: Animation, data: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(animation.when ?? {})) {
    if (!(key in data)) report(`${animation.id} never plays: "when" has "${key}", which is not in the data of ${animation.handles}`);
    else if (value !== null && data[key] !== null && typeof value !== typeof data[key]) report(`${animation.id} never plays: "${key}" is a ${typeof data[key]}, and not ${JSON.stringify(value)}`);
  }
  for (const key of animation.needs ?? []) if (!Array.isArray(data[key])) report(`${animation.id} never plays: "needs" has "${key}", which is not a list in the data of ${animation.handles}`);
}

/**
 * Gives every step the animation that is meant for it, and data to suit it.
 * Only the code of a pack knows its conditions, and that code does not run
 * outside the page, so this is where the steps get their final form.
 */
export function castSteps(board: Storyboard, animations: Animation[], casting: Casting): { board: Storyboard; chosen: (Animation | null)[] } {
  const chosen = casting.ids.map((id) => animations.find((item) => item.id === id) ?? null);
  const steps = board.steps.map((step, index): Step => {
    const animation = chosen[index];
    if (!animation) return step;
    checkCondition(animation, step.data as Record<string, unknown>);
    const spot = { ...step, ...(animation.spotlight ? { spotlight: true } : {}) } as Step;
    const options = [...((animation.abstract && casting.hidden?.[step.action]) || [step.data, ...(casting.data[step.action] ?? [])])].map((data) => ({ ...spot, data }) as Step);
    const patched = { ...spot, data: { ...step.data, ...animation.when } } as Step;
    const suited = [...options, patched].find((option) => fits(animation, option));
    if (!suited && (animation.min ?? 0) > step.seconds) report(`${animation.id} hardly ever plays: it needs ${animation.min} s, and a step of this kind lasts ${step.seconds} s at most`);
    return suited ?? patched;
  });
  return { board: { ...board, steps }, chosen };
}
