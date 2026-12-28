import type { Brush, Theme } from "@ekonte/stage";

/**
 * Pixel art as text: one character per pixel. `.` is empty; the others are
 * theme colors, so sprites follow whatever theme the pack is used with.
 */
const INKS: Record<string, keyof Theme["colors"]> = { w: "onPanel", y: "agent", r: "bad", g: "good", b: "look", m: "mutedOnPanel", k: "panel" };

/**
 * Draws a sprite with its bottom center at a point. `pixel` is the size of
 * one of its pixels, and `flip` mirrors it.
 */
export function sprite(g: Brush, theme: Theme, rows: string[], x: number, y: number, pixel: number, flip = false): void {
  const columns = Math.max(...rows.map((row) => row.length));
  const left = x - (columns * pixel) / 2;
  const top = y - rows.length * pixel;
  for (const [line, row] of rows.entries()) {
    for (let at = 0; at < row.length; at++) {
      const ink = INKS[row[at] as string];
      if (!ink) continue;
      g.fillStyle = theme.colors[ink] as string;
      const column = flip ? columns - 1 - at : at;
      // Slightly larger than a pixel, so that no gaps show between them.
      g.fillRect(left + column * pixel, top + line * pixel, pixel + 0.6, pixel + 0.6);
    }
  }
}

/** The hero: a small robot with a cursor for a face. */
export const HERO = [
  "...yy....",
  "...yy....",
  ".wwwwwww.",
  ".wkkkkkw.",
  ".wkgkgkw.",
  ".wkkkkkw.",
  ".wwwwwww.",
  "..yyyyy..",
  ".yyyyyyy.",
  ".y.yyy.y.",
  "...y.y...",
  "..ww.ww..",
];

/** The bug that a failing check lets loose. */
export const BOSS = [
  "..r.......r..",
  "...r.....r...",
  "..rrrrrrrrr..",
  ".rrwwrrrwwrr.",
  "rrrwkrrrkwrrr",
  "rrrrrrrrrrrrr",
  "r.rrkkkkkrr.r",
  "r.rkwkwkwkr.r",
  "..rrkkkkkrr..",
  ".rr..rrr..rr.",
  "rr..rr.rr..rr",
];

export const COIN = ["..yyyy..", ".yywwyy.", "yywyyyyy", "yywyyyyy", "yywyyyyy", "yywyyyyy", ".yyyyyy.", "..yyyy.."];

export const HEART = [".rr.rr.", "rrrrrrr", "rrrrrrr", ".rrrrr.", "..rrr..", "...r..."];

export const STAR = ["....y....", "....y....", "...yyy...", "yyyyyyyyy", ".yywywyy.", "..yyyyy..", ".yyy.yyy.", ".yy...yy.", "yy.....yy"];

/** Second frame of the hero's run. */
export const STEP = [...HERO.slice(0, 10), "..y...y..", ".ww....w."];

export const CHEST = ["yyyyyyyyyy", "ykkkkkkkky", "ykyyyyyyky", "yyyykkyyyy", "ykkykkykky", "ykkkkkkkky", "yyyyyyyyyy"];

export const BIRD = ["bb.....bb", ".bbb.bbb.", "..bbbbb..", "...bwb...", "....b...."];

export const BIRD_DOWN = ["....b....", "..bbbbb..", ".bbbwbbb.", "bb.....bb", "........."];
