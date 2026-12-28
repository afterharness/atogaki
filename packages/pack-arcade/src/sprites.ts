import type { Rng } from "@ekonte/stage";

/**
 * Pixel art as text: one character per pixel. `.` is empty; the others are
 * theme colors, so sprites follow whatever theme the pack is used with.
 */
const INKS: Record<string, string> = {
  w: "var(--on-dark)",
  y: "var(--accent-on-dark)",
  r: "var(--bad-on-dark)",
  g: "var(--good-on-dark)",
  m: "var(--muted-on-dark)",
  k: "var(--dark)",
};

/** Draws a sprite as crisp SVG, `width` pixels wide on the scene canvas. */
export function sprite(rows: string[], width: number, className = ""): string {
  const columns = Math.max(...rows.map((row) => row.length));
  const pixels = rows.flatMap((row, y) =>
    [...row].flatMap((ink, x) => (INKS[ink] ? [`<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${INKS[ink]}"/>`] : [])),
  );
  return `<svg class="sprite ${className}" viewBox="0 0 ${columns} ${rows.length}" width="${width}" height="${(width * rows.length) / columns}" shape-rendering="crispEdges" data-layout-ignore>${pixels.join("")}</svg>`;
}

/** The player: a small robot with a cursor for a face. */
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

/** The bug every failing check turns into. */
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

/** Square sparks for explosions, scattered with the scene's own randomness. */
export const sparks = (rng: Rng, count: number, className: string) =>
  Array.from({ length: count }, () => `<i class="${className}" style="background:${rng.pick(Object.values(INKS).slice(0, 4))}"></i>`).join("");
