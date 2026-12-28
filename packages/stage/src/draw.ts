import { cropChange, type DiffLine } from "@ekonte/schema/browser";
import { contrast, fade } from "./color.js";
import { clamp } from "./math.js";
import type { Box, Brush, FileState, Point, Scene, Shot } from "./scene.js";

/** Smallest text allowed on screen, in pixels of a 1080 px high frame. */
export const SMALLEST = 20;

const problems = new Set<string>();
let strict = false;

/** Turns on reporting of text that is hard to read. */
export const inspect = (on: boolean) => void (strict = on);

function report(problem: string): void {
  if (!strict || problems.has(problem)) return;
  problems.add(problem);
  console.error(`ekonte: ${problem}`);
}

export interface TextStyle {
  size?: number;
  weight?: 500 | 800;
  color: string;
  align?: "left" | "center" | "right";
  /** Font family; the theme's code font unless given. */
  font?: string;
  alpha?: number;
  /** Part of the scenery: may be small, because nobody has to read it. */
  scenery?: boolean;
}

const fontOf = (scene: Scene, style: TextStyle) => `${style.weight ?? 500} ${style.size ?? 26}px "${style.font ?? scene.theme.fonts.code}"`;

/** Width of a text in pixels. */
export function measure(g: Brush, scene: Scene, text: string, style: TextStyle): number {
  g.font = fontOf(scene, style);
  return g.measureText(text.replace(/█/g, "0")).width;
}

/**
 * Writes session text. Hidden text comes out as solid bars, so everything
 * from a session must be drawn with this or with a helper built on it.
 * `y` is the middle of the line.
 */
export function write(g: Brush, scene: Scene, text: string, x: number, y: number, style: TextStyle): void {
  const size = style.size ?? 26;
  const width = measure(g, scene, text, style);
  if (size < SMALLEST && !style.scenery) report(`text is ${size} px, smaller than ${SMALLEST}`);
  let at = x - (style.align === "center" ? width / 2 : style.align === "right" ? width : 0);
  g.save();
  g.globalAlpha *= style.alpha ?? 1;
  g.fillStyle = style.color;
  g.textBaseline = "middle";
  g.textAlign = "left";
  for (const piece of text.match(/█+|[^█]+/g) ?? []) {
    const wide = g.measureText(piece.replace(/█/g, "0")).width;
    if (piece.startsWith("█")) g.fillRect(at, y - size * 0.32, wide - size * 0.12, size * 0.64);
    else g.fillText(piece, at, y);
    at += wide;
  }
  g.restore();
}

/** Outlines a rounded box, ready to fill or stroke. */
export function rounded(g: Brush, box: Box, radius: number): void {
  g.beginPath();
  g.roundRect(box.x, box.y, Math.max(0, box.w), Math.max(0, box.h), radius);
}

/** Moves a box so that it is inside the frame, clear of the edges. */
export function keepInside(scene: Scene, box: Box, margin = 36): Box {
  return {
    ...box,
    x: clamp(box.x, margin, Math.max(margin, scene.frame.width - margin - box.w)),
    y: clamp(box.y, margin, Math.max(margin, scene.frame.height - margin - box.h)),
  };
}

/** Shortens text from the front, as paths are best known by their ends. */
export const tail = (text: string, max: number) => (text.length <= max ? text : `…${text.slice(1 - max)}`);

/** A path's last part, with its folder when the name alone says little. */
export function shortName(path: string): string {
  const parts = path.split("/");
  const name = parts.pop() ?? path;
  return parts.length > 0 && /^(index|main|mod|lib|init|__init__|types|scenes|package)\b/.test(name) ? `${parts.findLast((part) => part !== "src") ?? parts.at(-1)}/${name}` : name;
}

export interface TagStyle {
  size?: number;
  color?: string;
  alpha?: number;
  /** Which point of the tag sits at the given position. */
  anchor?: "bottom" | "top" | "center";
}

/** A small label with its own backing, readable over anything. Returns its box. */
export function tag(g: Brush, scene: Scene, text: string, at: Point, style: TagStyle = {}): Box {
  const size = style.size ?? 26;
  const { panel, onPanel } = scene.theme.colors;
  const color = style.color ?? onPanel;
  if (contrast(panel, color) < 4.5) report(`tag color ${color} is hard to read on ${panel}`);
  const width = measure(g, scene, text, { size, color }) + size * 1.1;
  const height = size * 1.7;
  const lift = { bottom: height, top: 0, center: height / 2 }[style.anchor ?? "bottom"];
  const box = keepInside(scene, { x: at.x - width / 2, y: at.y - lift, w: width, h: height });
  g.save();
  g.globalAlpha *= clamp(style.alpha ?? 1);
  g.fillStyle = panel;
  rounded(g, box, 7);
  g.fill();
  write(g, scene, text, box.x + size * 0.55, box.y + height / 2 + 1, { size, color });
  g.restore();
  return box;
}

/**
 * A command as it would look in a terminal, at the bottom of the frame. It
 * fades three times as fast as `alpha`, since the next one takes its place.
 * `typed` is the share already typed, and `lines` appear below it.
 */
export function terminal(g: Brush, scene: Scene, command: string, typed: number, options: { lines?: { text: string; color: string }[]; alpha?: number; mark?: string; from?: string } = {}): Box {
  const { width, height } = scene.frame;
  const { colors } = scene.theme;
  const size = 32;
  const room = Math.floor((width - 200) / (size * 0.6)) - 2;
  const shown = command.length > room ? `${command.slice(0, room - 1)}…` : command;
  const lines = (options.lines ?? []).map((line) => ({ ...line, text: line.text.slice(0, Math.floor((width - 200) / (26 * 0.6))) }));
  const wide = Math.max((shown.length + 2) * size * 0.6, ...lines.map((line) => line.text.length * 26 * 0.6)) + 56;
  const high = 68 + lines.length * 40 + (lines.length ? 10 : 0);
  const box = { x: (width - wide) / 2, y: height - 56 - high, w: wide, h: high };
  g.save();
  g.globalAlpha *= clamp(1 - 3 * (1 - (options.alpha ?? 1)));
  g.fillStyle = colors.panel;
  rounded(g, box, 10);
  g.fill();
  if (options.mark) {
    g.fillStyle = options.mark;
    rounded(g, { ...box, w: 8 }, 4);
    g.fill();
  }
  write(g, scene, options.from ?? "$", box.x + 28, box.y + 35, { size, color: options.mark ?? colors.mutedOnPanel, weight: 800 });
  const letters = Math.round(clamp(typed) * shown.length);
  write(g, scene, shown.slice(0, letters), box.x + 28 + size * 1.2, box.y + 35, { size, color: colors.onPanel });
  if (typed < 1) {
    g.fillStyle = colors.agent;
    g.fillRect(box.x + 30 + size * 1.2 + letters * size * 0.6, box.y + 18, size * 0.5, 34);
  }
  for (const [index, line] of lines.entries()) write(g, scene, line.text, box.x + 28, box.y + 90 + index * 40, { size: 26, color: line.color });
  g.restore();
  return box;
}

/** The pieces a text streams in: words, signs, and stretches of hidden text. */
export const pieces = (text: string): string[] => text.match(/\s*(█+|\w{1,7}|[^\w\s█]{1,2}|\s)/g) ?? [];

/**
 * The part of a text that has streamed in at `k`, from 0 to 1. It arrives a
 * word or a sign at a time, the way a model writes.
 */
export function streamed(text: string, k: number): string {
  if (k >= 1) return text;
  const reached = clamp(k) * text.length;
  let shown = "";
  for (const token of pieces(text)) {
    if (shown.length + token.length > reached) break;
    shown += token;
  }
  return shown;
}

/** The first lines of a change, in a size that fits beside a file. */
export function brief(lines: DiffLine[]): DiffLine[] {
  const first = lines.findIndex((line) => line.op !== " ");
  return cropChange(lines.length > 8 ? lines.slice(Math.max(0, first - 1)).slice(0, 8) : lines, 52);
}

/** Share of a change's playing time that a line takes, relative to the others. */
export const lineWeight = (line: DiffLine) => (line.op === "+" ? line.text.trim().length + 3 : line.op === "-" ? 9 : 0);

/**
 * How far each line of a change has got when `k` of the whole has played.
 * Added lines take as long as they have characters, and removed ones only a
 * moment, so most of the time goes to the new code.
 */
export function streamLines(lines: DiffLine[], k: number): number[] {
  const weights = lines.map(lineWeight);
  let left = clamp(k) * weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => {
    const done = weight === 0 ? 1 : clamp(left / weight);
    left -= weight;
    return done;
  });
}

/**
 * Changed lines on a panel. `typed` runs from 0 to 1 over all of them:
 * removed lines are struck out as it passes, and added lines stream in behind
 * a cursor.
 */
export function diff(g: Brush, scene: Scene, lines: DiffLine[], at: Point, typed: number, options: { size?: number; alpha?: number; title?: string } = {}): Box {
  const { colors } = scene.theme;
  const size = options.size ?? 26;
  const row = size * 1.45;
  const char = size * 0.6;
  const head = options.title ? row * 1.15 : 0;
  const box = keepInside(scene, {
    x: at.x,
    y: at.y,
    w: Math.max(...lines.map((line) => line.text.length), options.title?.length ?? 0) * char + size * 2.6,
    h: lines.length * row + size * 0.9 + head,
  });
  g.save();
  g.globalAlpha *= clamp(options.alpha ?? 1);
  g.fillStyle = fade(colors.panel, 0.94);
  rounded(g, box, 10);
  g.fill();
  if (options.title) write(g, scene, options.title, box.x + size * 0.7, box.y + size * 0.45 + row / 2, { size: Math.max(SMALLEST, size * 0.85), color: colors.mutedOnPanel });
  const progress = streamLines(lines, typed);
  for (const [index, line] of lines.entries()) {
    const y = box.y + size * 0.45 + head + (index + 0.5) * row;
    const color = line.op === "+" ? colors.good : line.op === "-" ? colors.bad : colors.mutedOnPanel;
    const done = progress[index] as number;
    const x = box.x + size * 1.7;
    if (line.op !== " " && (line.op === "-" || done > 0)) {
      g.fillStyle = fade(color, 0.13);
      g.fillRect(box.x, y - row / 2, box.w * (line.op === "-" ? 1 : done), row);
      write(g, scene, line.op, box.x + size * 0.6, y, { size, color, weight: 800 });
    }
    const shown = line.op === "+" ? streamed(line.text, done) : line.text;
    write(g, scene, shown, x, y, { size, color });
    if (line.op === "+" && done > 0 && done < 1) {
      g.fillStyle = colors.agent;
      g.fillRect(x + shown.length * char + 2, y - size * 0.55, char, size * 1.1);
    }
    if (line.op === "-" && done > 0) {
      g.fillStyle = color;
      g.fillRect(x, y - 1, line.text.length * char * done, 3);
    }
  }
  g.restore();
  return box;
}

/**
 * On which side of a file a panel goes: 1 for right, −1 for left. It goes by
 * the file's fixed place in the world, so a panel stays on its side while the
 * camera moves.
 */
export function roomySide(scene: Scene, file: FileState): 1 | -1 {
  const center = scene.files.reduce((sum, { place }) => sum + place.x + place.w / 2, 0) / scene.files.length;
  return file.place.x + file.place.w / 2 > center ? -1 : 1;
}

/**
 * The code of an edit, streaming in on a panel beside its file, for
 * animations that show the edit in some other way. Draws nothing when there
 * is no code to read. Returns the panel.
 */
export function codeBeside(g: Brush, { visits, data, p, out, scene, frame }: Shot<"edit">): Box | null {
  const file = visits[0]?.file;
  const show = clamp(p / 0.12);
  if (!file || scene.abstract || data.lines.length === 0 || show <= 0) return null;
  const { view } = file;
  const lines = brief(data.lines);
  const longest = Math.max(24, ...lines.map((line) => line.text.length));
  const size = clamp((frame.width * 0.4) / ((longest + 4) * 0.6), 22, 32);
  const wide = (longest + 4) * size * 0.6;
  const right = roomySide(scene, file) > 0;
  // A square frame has no room at the side, so the panel goes underneath.
  const at = frame.width > frame.height ? { x: right ? view.x + view.w + 110 : view.x - 110 - wide, y: view.y - 60 } : { x: (frame.width - wide) / 2, y: view.y + view.h + 80 };
  return diff(g, scene, lines, at, (p - 0.1) / 0.72, { size, alpha: show * (1 - out) });
}

/** A circle line. */
export function ring(g: Brush, at: Point, radius: number, width: number, color: string): void {
  if (radius <= 0 || width <= 0) return;
  g.beginPath();
  g.arc(at.x, at.y, radius, 0, Math.PI * 2);
  g.lineWidth = width;
  g.strokeStyle = color;
  g.stroke();
}

/** A soft light that adds to what is behind it. */
export function glow(g: Brush, at: Point, radius: number, color: string, strength = 1): void {
  if (radius <= 0 || strength <= 0) return;
  const light = g.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius);
  light.addColorStop(0, fade(color, 0.6 * strength));
  light.addColorStop(0.4, fade(color, 0.2 * strength));
  light.addColorStop(1, fade(color, 0));
  g.save();
  g.globalCompositeOperation = "lighter";
  g.fillStyle = light;
  g.fillRect(at.x - radius, at.y - radius, radius * 2, radius * 2);
  g.restore();
}

/** A point on a curve that rises from `a` and comes down on `b`. */
export function arc(a: Point, b: Point, k: number, lift = 0.35): Point {
  const height = Math.hypot(b.x - a.x, b.y - a.y) * lift;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k - Math.sin(k * Math.PI) * height };
}

/** The middle of a box. */
export const middle = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** The middle of a box's upper edge. */
export const top = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y });

/** Breaks text into lines of at most `max` characters. */
export function wrap(text: string, max: number): string[] {
  const lines: string[] = [""];
  for (const word of text.split(/\s+/)) {
    const line = lines.at(-1) as string;
    if (line !== "" && line.length + word.length + 1 > max) lines.push(word);
    else lines[lines.length - 1] = line === "" ? word : `${line} ${word}`;
  }
  return lines;
}
