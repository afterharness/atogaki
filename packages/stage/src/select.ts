import type { Beat, Level, Storyboard } from "@ekonte/schema";
import { createRng } from "./rng.js";
import type { Need, Pack, Scene } from "./scene.js";

const LEVELS: Level[] = ["quiet", "standard", "rich"];

/** Whether a beat carries the data behind a need. */
function has(beat: Beat, need: Need): boolean {
  const data = beat.data as Record<string, unknown>;
  const filled = (key: string) => Array.isArray(data[key]) && (data[key] as unknown[]).length > 0;
  switch (need) {
    case "hunks":
      return filled("lines");
    case "hits":
    case "status":
      return typeof data[need] === "number";
    default:
      return filled(need);
  }
}

/** Whether a scene can play a beat at all. */
export function fits(scene: Scene, beat: Beat): boolean {
  const data = beat.data as Record<string, unknown>;
  return (
    scene.handles === beat.action &&
    LEVELS.indexOf(scene.level) <= LEVELS.indexOf(beat.level) &&
    scene.seconds.min <= beat.seconds &&
    Object.entries(scene.when ?? {}).every(([key, value]) => data[key] === value) &&
    (scene.needs ?? []).every((need) => has(beat, need))
  );
}

/**
 * Picks a scene for every beat.
 *
 * For each beat, the first pack with any match supplies the scene. Among its
 * matches the choice is random but seeded, and weighted: scenes near the
 * ceiling are likelier, scenes with a more specific `when` are likelier, and
 * scenes already used become much less likely, most of all right after use.
 * A spotlight beat always gets the richest scene that fits, and among those
 * the one written most specifically for it.
 *
 * @throws when no pack can play a beat, which the core pack prevents.
 */
export function selectScenes(board: Storyboard, packs: Pack[]): Scene[] {
  const used: Scene[] = [];
  for (const [index, beat] of board.beats.entries()) {
    const matches = packs.map((pack) => pack.scenes.filter((scene) => fits(scene, beat))).find((list) => list.length > 0);
    if (!matches) throw new Error(`no scene can play beat ${beat.id} (${beat.action})`);
    const rank = (scene: Scene) => LEVELS.indexOf(scene.level);
    const best = Math.max(...matches.map(rank));
    const detail = (scene: Scene) => Object.keys(scene.when ?? {}).length;
    const richest = matches.filter((scene) => rank(scene) === best);
    const pool = beat.spotlight
      ? richest.filter((scene) => detail(scene) === Math.max(...richest.map(detail)))
      : matches;
    const weights = pool.map((scene) => {
      const level = [1, 0.35, 0.1][best - rank(scene)] as number;
      const specific = 1 + detail(scene);
      const uses = used.filter((other) => other === scene).length;
      return (level * specific * (used.at(-1) === scene ? 0.001 : 1)) / 4 ** uses;
    });
    let roll = createRng(board.seed, index)() * weights.reduce((sum, weight) => sum + weight, 0);
    const at = weights.findIndex((weight) => (roll -= weight) < 0);
    used.push(pool[at < 0 ? pool.length - 1 : at] as Scene);
  }
  return used;
}
