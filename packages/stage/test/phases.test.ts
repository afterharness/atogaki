import { describe, expect, test } from "vitest";
import type { Phase, Step } from "@atogaki/schema";
import { phaseShares, type PhaseOptions, type Scene } from "@atogaki/stage";

/** Steps one after another, each with a phase, or with an action that has none. */
const film = (...items: [Phase | "prompt" | "end", number][]): Scene["steps"] => {
  let t = 0;
  return items.map(([name, seconds]) => {
    const step = (name === "prompt" || name === "end" ? { action: name } : { action: "run", phase: name }) as Step;
    return { step, start: t, end: (t += seconds) };
  });
};
const at = (steps: Scene["steps"], t: number, options?: PhaseOptions) => phaseShares({ steps, t }, options);
const none = { explore: 0, change: 0, verify: 0, ship: 0 };

describe("phaseShares", () => {
  const steps = film(["prompt", 2], ["explore", 3], ["change", 3], ["change", 2], ["verify", 0.2], ["change", 4], ["ship", 1], ["end", 3]);

  test("one phase gives way to the next", () => {
    expect(at(steps, 1)).toEqual(none);
    expect(at(steps, 4)).toEqual({ ...none, explore: 1 });
    const { explore, change } = at(steps, 5.2);
    expect([explore, change]).toEqual([expect.closeTo(0.5), expect.closeTo(0.5)]);
    expect(at(steps, 8)).toEqual({ ...none, change: 1 });
    expect(at(steps, 17)).toEqual(none);
  });

  test("nothing jumps, and all shares add up to 1, also when a phase is shorter than its fade", () => {
    let last = at(steps, 2.4);
    for (let t = 2.4; t < 15.2; t += 1 / 60) {
      const now = at(steps, t);
      expect(Object.values(now).reduce((sum, share) => sum + share, 0)).toBeCloseTo(1);
      for (const name of Object.keys(none) as Phase[]) expect(Math.abs(now[name] - last[name])).toBeLessThan(0.13);
      last = now;
    }
  });

  test("a phase that is too short leaves the one around it as it is", () => {
    for (let t = 5.5; t < 15; t += 0.1) expect(at(steps, t, { least: 2 })).toEqual({ ...none, change: 1 });
    const loop = film(["change", 1.5], ["verify", 0.9], ["change", 1.5], ["end", 1]);
    expect(at(loop, 2, { least: 2 })).toEqual({ ...none, change: 1 });
    expect(at(film(["explore", 0.5], ["change", 3], ["end", 1]), 0.4, { least: 2 })).toEqual(none);
  });

  test("a prompt goes with the phase before it", () => {
    expect(at(film(["change", 2], ["prompt", 3], ["change", 2], ["end", 1]), 3.5, { least: 4 })).toEqual({ ...none, change: 1 });
  });

  test("a film without phases has none", () => {
    expect(at(film(["prompt", 2], ["end", 3]), 3)).toEqual(none);
    expect(at([], 0, { least: 2 })).toEqual(none);
  });
});
