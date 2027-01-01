import { leadOf, seedsOf, type Step, type Storyboard } from "@atogaki/schema/browser";
import { createRng } from "./rng.js";
import type { Animation, Pack } from "./scene.js";

/** Whether an animation can play a step. */
export function fits(animation: Animation, step: Step): boolean {
  const data = step.data as Record<string, unknown>;
  return (
    animation.handles === step.action &&
    (animation.min ?? 0) <= step.seconds &&
    (!animation.spotlight || step.spotlight === true) &&
    Object.entries(animation.when ?? {}).every(([key, value]) => data[key] === value) &&
    (animation.needs ?? []).every((key) => Array.isArray(data[key]) && data[key].length > 0)
  );
}

/** What patterns look at, which a manifest knows too, without the code of a pack. */
type Named = Pick<Animation, "id" | "handles">;

/**
 * Whether a list of patterns lets an animation play. A pattern is an id or
 * `pack/*`, and `!` in front leaves it out. Patterns only choose among
 * animations of the same action that they mention: a list that names two
 * ways to read says nothing about edits.
 */
export function allowed(animation: Named, patterns: string[], all: Named[]): boolean {
  const matches = (item: Named, pattern: string) =>
    pattern.endsWith("*") ? item.id.startsWith(pattern.slice(0, -1)) : item.id === pattern;
  if (patterns.some((pattern) => pattern.startsWith("!") && matches(animation, pattern.slice(1)))) return false;
  const wanted = patterns.filter((pattern) => !pattern.startsWith("!"));
  const rivals = all.filter((item) => item.handles === animation.handles);
  const speaks = wanted.some((pattern) => rivals.some((item) => matches(item, pattern)));
  return !speaks || wanted.some((pattern) => matches(animation, pattern));
}

/**
 * Picks the cold open of a film, or null when it has none. Names are all it
 * takes, so that the sounds can be made for the same one without running the
 * code of a pack.
 *
 * The opening that the storyboard names goes first. Otherwise the seed picks
 * one of the main pack and the packs that join it, or of the core pack when
 * those have none.
 *
 * @param packs the main pack first, and the core pack last.
 * @param coreJoins whether the core pack is part of the pool from the start.
 */
export function pickOpening(board: Storyboard, packs: { id: string; openings: string[] }[], coreJoins = packs.length === 1): string | null {
  if (leadOf(board) === 0) return null;
  const idsOf = (from: typeof packs) => from.flatMap(({ id, openings }) => openings.map((name) => `${id}/${name}`));
  const named = idsOf(packs).find((id) => id === board.open?.animation);
  if (named) return named;
  const own = idsOf(coreJoins ? packs : packs.slice(0, -1));
  const pool = own.length > 0 ? own : idsOf(packs);
  return pool.length > 0 ? createRng(board.seed, 1300).pick(pool) : null;
}

/**
 * Picks an animation for every step, or none: the scene still changes by
 * itself, so a step without an animation is only quieter.
 *
 * The chosen pack and the ones that join it form one pool, and the core pack
 * steps in where the pool has nothing. Animations the list names count as
 * part of the pool. Among those that fit, the choice is seeded, prefers the
 * ones written most specifically for the step, or for abstract mode when the
 * film is in it, and avoids repeats.
 *
 * A step can name its animation itself. That goes before the list, but not
 * before what the animation needs, nor before what abstract mode leaves out.
 *
 * @param packs the main pack first, and the core pack last.
 * @param coreJoins whether the core pack is part of the pool from the start.
 */
export function selectAnimations(board: Storyboard, packs: Pack[], coreJoins = packs.length === 1): (Animation | null)[] {
  const all = packs.flatMap((pack) => pack.animations);
  const patterns = board.animations ?? [];
  const hidden = board.mode === "abstract";
  const suited = all.filter((item) => (item.abstract ?? hidden) === hidden);
  const usable = suited.filter((item) => allowed(item, patterns, all));
  const named = new Set(patterns.filter((pattern) => !pattern.startsWith("!")));
  const core = new Set(coreJoins ? [] : packs.at(-1)?.animations);
  const used: Animation[] = [];
  const seeds = seedsOf(board.steps);
  return board.steps.map((step, index) => {
    const pinned = suited.find((item) => item.id === step.animation && fits(item, step));
    if (pinned) {
      used.push(pinned);
      return pinned;
    }
    const matches = usable.filter((item) => fits(item, step));
    const first = matches.filter((item) => !core.has(item) || named.has(item.id));
    const wide = first.length > 0 ? first : matches;
    // An animation made for the turning point always gets it.
    const special = wide.filter((item) => item.spotlight);
    const pool = special.length > 0 ? special : wide;
    if (pool.length === 0) return null;
    const weights = pool.map((item) => {
      const uses = used.filter((other) => other === item).length;
      const recent = used.findLast((other) => other.handles === item.handles) === item;
      return ((1 + 2 * Object.keys(item.when ?? {}).length + (item.abstract ? 3 : 0)) * (recent ? 0.05 : 1)) / 2 ** uses;
    });
    let roll = createRng(board.seed, seeds[index] as number)() * weights.reduce((sum, weight) => sum + weight, 0);
    const at = weights.findIndex((weight) => (roll -= weight) < 0);
    const picked = pool[at < 0 ? pool.length - 1 : at] as Animation;
    used.push(picked);
    return picked;
  });
}
