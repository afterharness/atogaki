import type { DiffLine } from "@atogaki/schema/browser";
import { contrast, fade } from "./color.js";
import { hiddenText } from "./glyph.js";
import { report } from "./inspect.js";
import { clamp, easeOut } from "./math.js";
import { safeArea, safeBottom, type Box, type Brush, type FileState, type Point, type Scene, type Shot } from "./scene.js";

/** Smallest text allowed on screen, in pixels of a frame whose shorter side has 1080. */
export const SMALLEST = 20;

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
  /** Tells lines apart that are drawn one by one, so that hidden ones do not all look the same. */
  line?: number;
}

const fontOf = (scene: Scene, style: TextStyle) => `${style.weight ?? 500} ${style.size ?? 26}px "${style.font ?? scene.theme.fonts.code}"`;

/** Width of a text in pixels. */
export function measure(g: Brush, scene: Scene, text: string, style: TextStyle): number {
  g.font = fontOf(scene, style);
  return g.measureText(text.replace(/█/g, "0")).width;
}

/**
 * The color of a hidden word. Plain text gets the colors of the files, as
 * there is nothing to read that they could distract from. A color with a
 * meaning, such as that of a removed line, stays as it is.
 */
function wordColor({ theme }: Scene, color: string, key: number): string {
  const { panel, onPanel, files, look, agent } = theme.colors;
  if (color !== onPanel) return color;
  const clear = [onPanel, look, agent, ...files].filter((item) => contrast(panel, item) >= 4.5);
  return clear[key % clear.length] ?? color;
}

/**
 * Writes session text. Hidden text comes out in the signs of a script that
 * does not exist, so everything from a session must be drawn with this or
 * with a helper built on it. `y` is the middle of the line.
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
  for (const [index, piece] of (text.match(/█+|[^█]+/g) ?? []).entries()) {
    const wide = g.measureText(piece.replace(/█/g, "0")).width;
    // Scenery keeps its place, which tells words apart that are written one by one.
    const key = index + (style.line ?? 0) * 31 + (style.scenery ? Math.round(Math.abs(x) / 8) * 7 : 0);
    if (piece.startsWith("█")) hiddenText(g, { x: at, y }, piece.length, wide / piece.length, size, key, wordColor(scene, style.color, key + piece.length), style.scenery ? null : scene.t);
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

/** Moves a box so that it is inside the safe part of the frame, clear of the edges. */
export function keepInside(scene: Scene, box: Box, margin = 36): Box {
  const area = safeArea(scene.frame, margin);
  const top = Math.max(area.y, scene.inset);
  return {
    ...box,
    x: clamp(box.x, area.x, Math.max(area.x, area.x + area.w - box.w)),
    y: clamp(box.y, top, Math.max(top, area.y + area.h - box.h)),
  };
}

/** Shortens text from the front, as paths are best known by their ends. */
export const tail = (text: string, max: number) => (text.length <= max ? text : `…${text.slice(1 - max)}`);

/**
 * Leaves only the type of hidden file names in a text, as in `.ts  +64 −2`.
 * Labels go without the rest, since it says nothing. Lists of files keep it,
 * as it tells one from another.
 */
export const typeOnly = (text: string): string => text.replace(/█+(?:\/█+)*(\.[a-z]{1,5})(?![\w█])/g, "$1");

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
export function tag(g: Brush, scene: Scene, words: string, at: Point, style: TagStyle = {}): Box {
  const text = typeOnly(words);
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
 * A command as it would look in a terminal, at the bottom of the safe part of the frame. It
 * fades three times as fast as `alpha`, since the next one takes its place.
 * `typed` is the share already typed, and `lines` appear below it.
 */
export function terminal(g: Brush, scene: Scene, command: string, typed: number, options: { lines?: { text: string; color: string }[]; alpha?: number; mark?: string; from?: string } = {}): Box {
  const { width } = scene.frame;
  const area = safeArea(scene.frame, 56);
  const { colors } = scene.theme;
  const size = 32;
  const inner = Math.min(width - 200, area.w - 56);
  const room = Math.floor(inner / (size * 0.6)) - 2;
  const shown = command.length > room ? `${command.slice(0, room - 1)}…` : command;
  const lines = (options.lines ?? []).map((line) => ({ ...line, text: line.text.slice(0, Math.floor(inner / (26 * 0.6))) }));
  const wide = Math.max((shown.length + 2) * size * 0.6, ...lines.map((line) => line.text.length * 26 * 0.6)) + 56;
  const high = 68 + lines.length * 40 + (lines.length ? 10 : 0);
  const box = { x: (width - wide) / 2, y: safeBottom(scene.frame, 56) - high, w: wide, h: high };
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
  for (const [index, line] of lines.entries()) write(g, scene, line.text, box.x + 28, box.y + 90 + index * 40, { size: 26, color: line.color, line: index + 1 });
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

/** A row of a panel. `more` marks one that goes on with the line above it. */
export type Row = DiffLine & { more: boolean };

/**
 * Breaks long lines the way an editor wraps them: after a space or a sign,
 * with the rest indented below. `more` marks the rows that go on with a line.
 */
export function wrapped(lines: DiffLine[], room: number): Row[] {
  return lines.flatMap((line) => {
    const rows: Row[] = [];
    const lead = " ".repeat(Math.min(Math.max(0, line.text.search(/\S/)) + 4, Math.floor(room / 3)));
    let left = line.text;
    while (left.length > room) {
      const fits = left.slice(0, room);
      const cut = Math.max(fits.lastIndexOf(" "), fits.search(/[,;(){}[\]|&][^,;(){}[\]|&]*$/)) + 1;
      const at = cut > room * 0.5 ? cut : room;
      rows.push({ op: line.op, text: left.slice(0, at).trimEnd(), more: rows.length > 0 });
      left = lead + left.slice(at).trimStart();
    }
    return [...rows, { op: line.op, text: left, more: rows.length > 0 }];
  });
}

/** The space a code panel may take up, in pixels, and how large its text may be. */
export interface PanelStyle {
  wide?: number;
  high?: number;
  /** Largest text size. Less code gets larger text. */
  most?: number;
  /** Smallest text size. Code that is still too long then wraps and scrolls. */
  least?: number;
  title?: string;
}

/**
 * Works out how a change fits on a panel, before it is drawn: its text size,
 * its wrapped rows, how many of them are in view at once, and its own size.
 * A world that sets a part of the frame aside for code decides the largest size.
 * In an upright frame it gets the width of the safe part, and less than half of its height.
 */
export function panel(scene: Scene, lines: DiffLine[], { wide, high, most = 32, least = 22, title }: PanelStyle = {}): { size: number; rows: Row[]; visible: number; head: number; w: number; h: number } {
  const { width, height, safe } = scene.frame;
  const isWide = width > height;
  const area = safeArea(scene.frame);
  const room = scene.board ?? {
    w: Math.min(wide ?? width * (isWide ? 0.41 : 0.86), area.w),
    h: Math.min(high ?? safe.h * (isWide ? 0.7 : 0.44), area.h - (scene.inset - safe.y)),
  };
  const longest = Math.max(24, title?.length ?? 0, ...lines.map((line) => line.text.length));
  const size = clamp(Math.min(room.w / (longest * 0.6 + 2.6), room.h / ((lines.length + (title ? 1.15 : 0)) * 1.45 + 0.9)), least, Math.max(least, most));
  const row = size * 1.45;
  const head = title ? row * 1.15 : 0;
  const rows = wrapped(lines, Math.max(20, Math.floor((room.w / size - 2.6) / 0.6)));
  const visible = clamp(Math.floor((room.h - size * 0.9 - head) / row), 1, Math.max(1, rows.length));
  const letters = Math.max(24, title?.length ?? 0, ...rows.map((line) => line.text.length));
  return { size, rows, visible, head, w: Math.min(room.w, letters * size * 0.6 + size * 2.6), h: visible * row + size * 0.9 + head };
}

/** The row the writing has got to at `k`, counted from the top. */
function reached(rows: DiffLine[], k: number): number {
  const progress = streamLines(rows, k);
  const at = progress.findIndex((done) => done < 1);
  return at < 0 ? rows.length : at + (progress[at] as number);
}

/**
 * Rows scrolled out of view at `k`, so that the cursor stays in the lower
 * part of the panel. Rows that take no time to write would make it jump, so
 * it goes by the average over a short stretch.
 */
export function scrolled(rows: DiffLine[], visible: number, k: number): number {
  if (rows.length <= visible) return 0;
  const steps = 12;
  let sum = 0;
  for (let step = 0; step <= steps; step++) sum += reached(rows, clamp(k + (step / steps - 0.5) * 0.12));
  return clamp(sum / (steps + 1) - visible * 0.6, 0, rows.length - visible) * (k >= 1 ? 1 : easeOut(k / 0.1));
}

/** How solid a code panel is beside its file, where it hides little. */
const SOLID = 0.94;

/**
 * How solid it is in a square or upright frame, where it lies over the scene.
 * The panel is as large as the finished code from the start, so what has no
 * text yet lets the scene through, and only written rows get a firm backing.
 */
const SHEER = { panel: 0.45, text: 0.6 };

/**
 * Changed lines on a panel. `typed` runs from 0 to 1 over all of them:
 * removed lines are struck out as it passes, and added lines stream in behind
 * a cursor. Nothing is left out: long lines wrap, and the panel scrolls when
 * there are more than fit. Use `panel` with the same options to know its size.
 * In a frame that is not wide, the scene shows through where there is no text.
 */
export function diff(g: Brush, scene: Scene, lines: DiffLine[], at: Point, typed: number, options: PanelStyle & { alpha?: number } = {}): Box {
  const { colors } = scene.theme;
  const { size, rows, visible, head, w, h } = panel(scene, lines, options);
  const row = size * 1.45;
  const char = size * 0.6;
  const box = keepInside(scene, { ...at, w, h });
  g.save();
  g.globalAlpha *= clamp(options.alpha ?? 1);
  const isSheer = scene.frame.width <= scene.frame.height;
  g.fillStyle = fade(colors.panel, isSheer ? SHEER.panel : SOLID);
  rounded(g, box, 10);
  g.fill();
  const backing = fade(colors.panel, SHEER.text);
  if (isSheer && options.title) {
    g.save();
    g.clip();
    g.fillStyle = backing;
    g.fillRect(box.x, box.y, box.w, Math.round(box.y + size * 0.45 + head) - box.y);
    g.restore();
  }
  if (options.title) write(g, scene, typeOnly(options.title), box.x + size * 0.7, box.y + size * 0.45 + row / 2, { size: Math.max(SMALLEST, size * 0.85), color: colors.mutedOnPanel });
  const progress = streamLines(rows, typed);
  const above = scrolled(rows, visible, clamp(typed));
  g.beginPath();
  g.rect(box.x, box.y + head + size * 0.3, box.w, box.h - head - size * 0.6);
  g.clip();
  for (const [index, line] of rows.entries()) {
    if (index < above - 1 || index > above + visible) continue;
    const y = box.y + size * 0.45 + head + (index - above + 0.5) * row;
    const color = line.op === "+" ? colors.good : line.op === "-" ? colors.bad : colors.mutedOnPanel;
    const done = progress[index] as number;
    const x = box.x + size * 1.7;
    if (isSheer) {
      const [from, to] = [Math.round(y - row / 2), Math.round(y + row / 2)];
      g.fillStyle = backing;
      g.fillRect(box.x, from, box.w * (line.op === "+" ? done : 1), to - from);
    }
    if (line.op !== " " && (line.op === "-" || done > 0)) {
      g.fillStyle = fade(color, 0.13);
      g.fillRect(box.x, y - row / 2, box.w * (line.op === "-" ? 1 : done), row);
      if (!line.more) write(g, scene, line.op, box.x + size * 0.6, y, { size, color, weight: 800 });
    }
    const shown = line.op === "+" ? streamed(line.text, done) : line.text;
    write(g, scene, shown, x, y, { size, color, line: index });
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
 * Where a panel goes so that its file stays in sight: beside it, `gap`
 * pixels away, or along the bottom of a square or upright frame, which has no room at the side.
 * In a world that sets a part of the frame aside for code, it goes there.
 */
export function besideFile(scene: Scene, file: FileState, { w, h }: { w: number; h: number }, gap = 90): Point {
  const { width, height } = scene.frame;
  const { view } = file;
  if (scene.board) return { x: scene.board.x + scene.board.w - w, y: scene.board.y };
  if (width <= height) return { x: (width - w) / 2, y: safeBottom(scene.frame, 60) - h };
  return { x: roomySide(scene, file) > 0 ? view.x + view.w + gap : view.x - gap - w, y: view.y + Math.min(view.h, height * 0.5) / 2 - h / 2 };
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
 * is no code to read. Returns the panel, which has the name of the file on
 * it, so the animation only has to name the file when there is none.
 */
export function codeBeside(g: Brush, { visits, data, p, out, scene }: Shot<"edit">): Box | null {
  const file = visits[0]?.file;
  const show = clamp(p / 0.12);
  if (!file || scene.abstract || data.lines.length === 0 || show <= 0) return null;
  const title = `${shortName(file.path)}  +${data.added}${data.removed ? ` −${data.removed}` : ""}`;
  const at = besideFile(scene, file, panel(scene, data.lines, { title }));
  return diff(g, scene, data.lines, at, (p - 0.1) / 0.72, { title, alpha: show * (1 - out) });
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

/**
 * Lets the edges of the frame sink into a color, which keeps the eye at one
 * place. `strength` is how much is left of the color in the corners.
 */
export function vignette(g: Brush, { width, height }: { width: number; height: number }, at: Point, color: string, strength: number): void {
  const shade = g.createRadialGradient(at.x, at.y, Math.min(width, height) * 0.32, at.x, at.y, Math.hypot(width, height) * 0.58);
  shade.addColorStop(0, fade(color, 0));
  shade.addColorStop(1, fade(color, strength));
  g.fillStyle = shade;
  g.fillRect(0, 0, width, height);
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
  const width = Math.max(1, Math.floor(max));
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = "";
    }
    if (line) line += " ";
    for (const character of word) {
      if (line && line.length + character.length > width) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  return [...lines, line];
}
