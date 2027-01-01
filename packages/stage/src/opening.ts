import type { Slot, Step } from "@atogaki/schema/browser";
import { measure, middle, shortName, write, type TextStyle } from "./draw.js";
import { clamp } from "./math.js";
import { createRng } from "./rng.js";
import { safeArea, type Box, type Brush, type Lens, type OpeningShot, type Scene } from "./scene.js";

/** The part of a step that a cold open plays: from when its result is in until shortly before the next step. */
const SHOWN = [0.46, 0.95] as const;

/** The moment of the film that is underneath a cold open. */
export const momentAt = ({ start, end }: Slot, p: number): number => start + (end - start) * (SHOWN[0] + (SHOWN[1] - SHOWN[0]) * clamp(p));

const crop = (text: string, most = 110) => (text.length <= most ? text : `${text.slice(0, most - 1)}…`);

/** A line of output that says what went wrong, and not only that something did. */
const TELLING = /error|expected|exception|panic|cannot|undefined|not found|assert/i;

/** What a step says in large and in small. All of it is text that the step shows anyway. */
export function wordsOf(step: Step): { words: string; note: string } {
  const only = (words: string) => ({ words: crop(words), note: "" });
  switch (step.action) {
    case "run": {
      const { ok, output, command } = step.data;
      const lines = output.filter((line) => line.trim());
      const said = ok ? undefined : (lines.find((line) => TELLING.test(line)) ?? lines[0]);
      return said ? { words: crop(said.trim()), note: crop(command, 60) } : only(command);
    }
    case "edit":
      return { words: crop(shortName(step.data.path)), note: `+${step.data.added} −${step.data.removed}` };
    case "end":
      return only(`+${step.data.added} −${step.data.removed}`);
    case "prompt":
      return only(step.data.text);
    case "commit":
      return only(step.data.subject);
    case "search":
      return only(step.data.query);
    case "web":
      return only(step.data.host);
    case "read":
      return only(shortName(step.data.paths.at(-1) as string));
    case "spawn":
      return only(step.data.agents.map(({ name }) => name).join(", "));
  }
}

/** Where a step happens on screen: at what broke, at the file it is about, or in the middle. */
function placeOf(step: Step, scene: Scene): { x: number; y: number } {
  const { frame } = scene;
  const path = step.action === "edit" ? step.data.path : undefined;
  const broken = scene.files.reduce<Scene["files"][number] | undefined>((most, file) => (file.bad > (most?.bad ?? 0.05) ? file : most), undefined);
  const file = path === undefined ? (step.action === "run" && !step.data.ok ? broken : undefined) : scene.file(path);
  const area = safeArea(frame, 80);
  const at = file ? middle(file.view) : { x: frame.width / 2, y: area.y + area.h / 2 };
  return { x: clamp(at.x, area.x, area.x + area.w), y: clamp(at.y, area.y, area.y + area.h) };
}

/** Puts together what an opening is given to draw with. */
export function openingShot(step: Step, scene: Scene, p: number, seconds: number, seed: number): Omit<OpeningShot, "picture"> {
  const { colors } = scene.theme;
  const kind = step.action === "run" && !step.data.ok ? "failure" : step.action === "end" ? "result" : "change";
  const isGood = step.action === "end" ? step.data.ok : true;
  return {
    p, age: p * seconds, seconds, step, kind, ...wordsOf(step),
    tone: kind === "failure" || !isGood ? colors.bad : kind === "result" ? colors.good : colors.agent,
    at: placeOf(step, scene),
    scene, frame: scene.frame, theme: scene.theme,
    rng: createRng(seed, 1301),
  };
}

/** Applies a lens to everything that is drawn from now on. */
export function hold(g: Brush, { width, height }: { width: number; height: number }, { zoom = 1, at, turn = 0 }: Lens & { at: { x: number; y: number } }): void {
  // A tilted picture has to be larger to still reach into the corners.
  const [cos, sin] = [Math.cos(turn), Math.abs(Math.sin(turn))];
  const fill = Math.max(cos + (sin * height) / width, cos + (sin * width) / height);
  const scale = Math.max(1, zoom) * fill;
  // Turning goes around the middle, as the corners would show around any other point.
  g.translate(width / 2, height / 2);
  g.rotate(turn);
  g.scale(fill, fill);
  g.translate(-width / 2, -height / 2);
  const closer = scale / fill;
  g.translate(at.x, at.y);
  g.scale(closer, closer);
  g.translate(-at.x, -at.y);
}

/** Text broken into lines at the largest size that fits. */
export interface Fitted {
  size: number;
  lines: string[];
  /** Distance from one line to the next. */
  row: number;
  /** Width of the widest line, and height of all of them. */
  w: number;
  h: number;
}

/** Breaks text where a line is full, and inside of a word only if that is longer than a line. */
function broken(g: Brush, scene: Scene, text: string, style: TextStyle, width: number): { lines: string[]; isSplit: boolean } {
  const lines: string[] = [];
  let line = "";
  let isSplit = false;
  const wide = (part: string) => measure(g, scene, part, style) > width;
  for (const word of text.trim().split(/\s+/)) {
    const longer = line ? `${line} ${word}` : word;
    if (!wide(longer)) {
      line = longer;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const letter of word) {
      if (line && wide(line + letter)) {
        lines.push(line);
        line = "";
        isSplit = true;
      }
      line += letter;
    }
  }
  return { lines: [...lines, line], isSplit };
}

/**
 * Finds the largest size at which a text fits into a room, and breaks it into
 * lines there. What does not even fit at the smallest size loses its end.
 */
export function fitText(g: Brush, scene: Scene, text: string, room: { w: number; h: number }, style: Omit<TextStyle, "size" | "color"> & { most?: number; least?: number; leading?: number } = {}): Fitted {
  const { most = 190, least = 40, leading = 1.12, ...rest } = style;
  const at = (size: number): Fitted & { isSplit: boolean } => {
    const own = { ...rest, size, color: "#ffffff" };
    const { lines, isSplit } = broken(g, scene, text, own, room.w);
    return { size, lines, isSplit, row: size * leading, w: Math.max(...lines.map((line) => measure(g, scene, line, own))), h: lines.length * size * leading };
  };
  for (let size = most; size > least; size -= 6) {
    const found = at(size);
    if (found.h > room.h || found.isSplit) continue;
    // Lines of about the same length, so that no word is left alone on the last one.
    const own = { ...rest, size, color: "#ffffff" };
    let even = found.lines;
    for (let width = found.w - size * 0.3; width > room.w * 0.25; width -= size * 0.3) {
      const { lines, isSplit } = broken(g, scene, text, own, width);
      if (isSplit || lines.length > found.lines.length) break;
      even = lines;
    }
    return { ...found, lines: even, w: Math.max(...even.map((line) => measure(g, scene, line, own))) };
  }
  const small = at(least);
  const count = Math.max(1, Math.floor(room.h / small.row));
  if (small.lines.length <= count) return small;
  const lines = small.lines.slice(0, count);
  lines[count - 1] = `${(lines[count - 1] as string).slice(0, -1)}…`;
  return { ...small, lines, h: lines.length * small.row };
}

/**
 * Writes the words of a cold open as large as they fit into the safe part of
 * the frame, with the note below them. `shade` is the color of a soft shadow
 * that keeps them readable over a busy picture. Returns the box that they take.
 */
export function headline(g: Brush, shot: Omit<OpeningShot, "picture">, options: { y?: number; most?: number; color?: string; align?: "left" | "center"; font?: string; alpha?: number; room?: Box; shade?: string } = {}): Box {
  const { scene, words, note, frame, theme } = shot;
  const { most = 170, color = theme.colors.onPanel, align = "center", font = theme.fonts.display, alpha = 1 } = options;
  const area = options.room ?? safeArea(frame, 70);
  const small = Math.max(36, Math.min(48, most * 0.25));
  const below = note ? small * 1.9 : 0;
  const text = fitText(g, scene, words, { w: area.w, h: area.h * 0.62 - below }, { most, weight: 800, font });
  const h = text.h + below;
  const top = area.y + (area.h - h) * (options.y ?? 0.5);
  const x = align === "center" ? area.x + area.w / 2 : area.x;
  g.save();
  g.globalAlpha *= clamp(alpha);
  if (options.shade) {
    g.shadowColor = options.shade;
    g.shadowBlur = text.size * 0.45;
  }
  for (const [index, line] of text.lines.entries()) write(g, scene, line, x, top + (index + 0.5) * text.row, { size: text.size, color, weight: 800, font, align, line: index });
  if (note) write(g, scene, crop(note, Math.floor(area.w / (small * 0.62))), x, top + h - small * 0.6, { size: small, weight: 800, color, align, line: 9 });
  g.restore();
  return { x: align === "center" ? x - text.w / 2 : x, y: top, w: text.w, h };
}
