import { mix } from "./color.js";
import type { Brush, Point } from "./scene.js";

/**
 * The signs of a script that does not exist, as strokes over a grid of three
 * by three points, numbered row by row. They mean nothing, so a film in
 * abstract mode can be full of writing and still give nothing away.
 */
const SIGNS = [
  "0628", "036785", "2046", "174 35", "0258", "630 45", "147 02", "2 0368",
  "06 25 34", "13 175", "028 4", "0376 5", "8520", "345 1 7", "0415 7", "61 18 35",
  "2036 5", "01473", "258 036", "1375", "0246 8", "6780 5", "3012 47", "052 68",
].map((sign) => sign.split(" ").map((stroke) => [...stroke].map((point) => ({ x: (Number(point) % 3) / 2 - 0.5, y: Math.floor(Number(point) / 3) / 2 - 0.5 }))));

/** Mixes whole numbers into one that looks random. The same numbers always give the same one. */
export function scramble(...keys: number[]): number {
  let state = 0x2545f491;
  for (const key of keys) {
    state = Math.imul(state ^ (key + 0x9e3779b9), 0x85ebca6b) >>> 0;
    state = (state ^ (state >>> 13)) >>> 0;
  }
  return state;
}

/** Adds a sign to the current path, with its middle at `at`. `size` is that of the text it stands in for. */
export function traceGlyph(g: Brush, at: Point, size: number, key: number): void {
  const [wide, high] = [size * 0.4, size * 0.62];
  for (const stroke of SIGNS[key % SIGNS.length] as Point[][]) {
    for (const [index, point] of stroke.entries()) {
      const [x, y] = [at.x + point.x * wide, at.y + point.y * high];
      if (index > 0) g.lineTo(x, y);
      else {
        g.moveTo(x, y);
        // A stroke of one point is a dot, which only shows with some length.
        if (stroke.length === 1) g.lineTo(x + 0.01, y);
      }
    }
  }
}

/** Draws one sign, for animations that let hidden text fly around. Any whole number is a `key`. */
export function glyph(g: Brush, at: Point, size: number, key: number, color: string): void {
  if (size <= 0) return;
  g.beginPath();
  traceGlyph(g, at, size, key);
  g.lineWidth = size * 0.115;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.strokeStyle = color;
  g.stroke();
}

/** How often a second a sign may turn into another one, and the share of them that do. */
const TURNS = 1.6;
const RESTLESS = 0.22;

/** How far apart the bands of light are that run over hidden text, in signs, and how many signs they pass a second. */
const BAND = 17;
const SPEED = 13;

/**
 * Draws a stretch of hidden text: a sign for every character, some of which
 * keep turning into others, with a band of light running over them.
 *
 * @param from its left edge, on the middle of the line.
 * @param cell width of one character.
 * @param key tells it from other stretches of the same length.
 * @param t the time in the film, or null to keep it still.
 */
export function hiddenText(g: Brush, from: Point, count: number, cell: number, size: number, key: number, color: string, t: number | null): void {
  g.save();
  g.lineWidth = Math.max(1, size * 0.1);
  g.lineCap = "round";
  g.lineJoin = "round";
  for (let index = 0; index < count; index++) {
    const own = scramble(count, index, key);
    const restless = t !== null && (own >>> 8) % 100 < RESTLESS * 100;
    const turn = restless ? Math.floor((t as number) * TURNS + ((own >>> 4) % 97) / 97) : 0;
    const away = t === null ? BAND / 2 : (((index + key * 3 - t * SPEED) % BAND) + BAND) % BAND;
    const light = Math.max(0, 1 - Math.min(away, BAND - away) / 3.5);
    g.beginPath();
    traceGlyph(g, { x: from.x + (index + 0.5) * cell, y: from.y }, size, scramble(own, turn) >>> 5);
    g.strokeStyle = light > 0 ? mix(color, "#ffffff", 0.7 * light) : color;
    g.stroke();
  }
  g.restore();
}
