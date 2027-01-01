import { ANY_OPEN, NO_OPEN } from "@atogaki/director";
import { checkPatterns, openingIds, playable, type PackRef } from "@atogaki/render";
import type { Storyboard } from "@atogaki/schema";
import type { Style } from "../policy.js";
import { findPacks, type NamedPack } from "../setup.js";

/** Themes that are a part of Atogaki. */
const THEMES = ["dawn", "night"];

/** Everything a video can look like with the packs on this computer. */
export async function findLooks() {
  const { packs, broken } = await findPacks({});
  return {
    packs: packs.map(({ name, ref }) => ({
      name,
      ...(ref.description ? { description: ref.description } : {}),
      has_theme: ref.theme !== undefined,
      animations: Object.fromEntries(Object.entries(ref.animations).map(([action, names]) => [action, names.map((animation) => `${ref.id}/${animation}`)])),
      openings: Object.fromEntries(Object.entries(ref.openings).map(([opening, what]) => [`${ref.id}/${opening}`, what])),
    })),
    themes: [...THEMES, ...packs.filter(({ name, ref }) => ref.theme && !THEMES.includes(name)).map(({ name }) => name)],
    notes: broken.map(({ name, reason }) => `The pack ${name} does not work: ${reason}`),
  };
}

/**
 * Makes sure that a look can be drawn before it is saved.
 *
 * Packs and themes go by name only, and only those that a person has put on
 * this computer. The path of a folder would let an agent bring in code or
 * files of its own choice. A path that was there before, which the person or
 * their settings chose, may stay.
 *
 * @param before the look that is being changed.
 * @param pinned ids of the steps whose animation was just named.
 * @param open the cold open that was just asked for, if any was.
 * @throws saying what is not there.
 */
export async function checkLook(board: Storyboard, before: Partial<Omit<Style, "open">>, pinned: string[] = [], open?: string): Promise<void> {
  const { packs: shelf } = await findPacks({});
  const own = [before.pack, ...(before.with ?? [])];
  const asked = [board.pack, ...(board.with ?? [])];
  const missing = asked.find((name) => !own.includes(name) && !shelf.some((pack) => pack.name === name));
  if (missing) throw new Error(`there is no pack "${missing}" on this computer; list_looks names those that are. Only the person can install more, with: atogaki pack install <name>`);

  const { packs } = await findPacks({ pack: board.pack, with: board.with });
  const refs = [...new Set([...asked, "core"])].map((name) => (packs.find((pack) => pack.name === name) as NamedPack).ref);
  const themes = [...THEMES, ...shelf.filter(({ ref }) => ref.theme).map(({ name }) => name), ...refs.flatMap(({ theme }) => theme?.id ?? [])];
  if (board.theme && board.theme !== before.theme && !themes.includes(board.theme)) throw new Error(`there is no theme "${board.theme}"; there are ${[...new Set(themes)].join(", ")}`);
  checkPatterns(board.animations ?? [], refs.filter(hasAnimations));
  const openings = refs.flatMap(openingIds);
  if (open !== undefined && open !== ANY_OPEN && open !== NO_OPEN && !openings.includes(open)) throw new Error(`the packs of this video have no cold open "${open}"; there are ${openings.join(", ")}`);
  const all = playable([], refs);
  for (const { id, action, animation } of board.steps) {
    if (!animation || !pinned.includes(id) || all.some((item) => item.id === animation && item.action === action)) continue;
    const fitting = all.filter((item) => item.action === action).map((item) => item.id);
    throw new Error(`${id} is a ${action} step, and the packs of this video have no animation "${animation}" for that; there are ${fitting.join(", ")}`);
  }
}

const hasAnimations = ({ animations }: PackRef) => Object.keys(animations).length > 0;
