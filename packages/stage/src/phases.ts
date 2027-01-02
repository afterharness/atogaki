import type { Phase } from "@atogaki/schema/browser";
import { clamp, easeInOut } from "./math.js";
import type { Scene } from "./scene.js";

/** How present each phase is at one moment, from 0 to 1. */
export type PhaseShares = Record<Phase, number>;

export interface PhaseOptions {
  /** Seconds in which one phase gives way to the next. */
  fade?: number;
  /**
   * Shortest time, in seconds, that a phase has to last to count. The phase
   * before it goes on instead. Half of the phases in a film are over within
   * two seconds, so a world that changes as a whole would flicker without this.
   */
  least?: number;
}

interface Span {
  name: Phase;
  start: number;
  end: number;
}

/** When the film is in which phase, without those that are too short. What has no phase, such as a prompt, belongs to the one before it. */
function spansOf(steps: Scene["steps"], least: number): Span[] {
  const spans: Span[] = [];
  for (const { step, start, end } of steps) {
    const last = spans.at(-1);
    if (step.action === "end") {
      if (last) last.end = Math.min(last.end, start);
      break;
    }
    if (step.phase && step.phase !== last?.name) {
      if (last) last.end = start;
      spans.push({ name: step.phase, start, end });
    } else if (last) last.end = Math.max(last.end, end);
  }
  // The shortest goes first, as the two around it may be one long phase without it.
  for (;;) {
    const long = spans.map(({ start, end }) => end - start);
    const at = long.indexOf(Math.min(...long));
    if (at < 0 || (long[at] as number) >= least) return spans;
    const [gone] = spans.splice(at, 1) as [Span];
    const [before, after] = [spans[at - 1], spans[at]];
    if (!before) continue;
    before.end = gone.end;
    if (after?.name !== before.name) continue;
    before.end = after.end;
    spans.splice(at, 1);
  }
}

/**
 * How present each phase is at a moment, so that a world can move from one to
 * the next. `scene.phase` only tells which one it is, which is not enough to
 * fade out the one before.
 *
 * All shares add up to 1, apart from the beginning, before there is a phase,
 * and the ending, which is in none. They change smoothly however short a phase
 * is, and are all 0 in a film that was planned before steps had a phase.
 *
 * @param moment a scene, or any other moment of the steps that a course is planned from.
 */
export function phaseShares({ steps, t }: Pick<Scene, "steps" | "t">, { fade = 0.4, least = 0 }: PhaseOptions = {}): PhaseShares {
  const shares: PhaseShares = { explore: 0, change: 0, verify: 0, ship: 0 };
  const since = (at: number) => (fade > 0 ? easeInOut((t - at) / fade) : Number(t >= at));
  // What has come in of a phase, less what has gone again, is never below 0, and does not jump if it ends before it is all there.
  for (const { name, start, end } of spansOf(steps, least)) shares[name] = clamp(shares[name] + since(start) - since(end));
  return shares;
}
