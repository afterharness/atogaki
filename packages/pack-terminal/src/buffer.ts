import { clamp, createRng, easeInOut, easeOut, fade, glow, part, streamed, streamLines, write, type Box, type Brush, type Point, type Scene, type Theme } from "@ekonte/stage";
import { fill, hash, shades } from "./ui.js";

type Lines = Extract<Scene["steps"][number]["step"], { action: "edit" }>["data"]["lines"];

/** What an editor window shows of an edit. */
export interface Edited {
  path: string;
  lines: Lines;
  added: number;
}

const WORDS = new Set(
  "abstract as async await break case catch class const continue def default defer del do elif else enum export extends false final finally fn for from func function go if impl implements import in interface is lambda let match mod mut namespace new nil None not null or and package private protected pub public raise return self static struct super switch this throw trait true True False try type typeof undefined union use var void where while with yield".split(" "),
);

const TOKENS = /(\/\/.*|\/\*.*|#\s.*)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d[\w.]*)|([A-Za-z_$][\w$]*)|(\s+)|(█+|.)/g;

/** Writes a line of code in color. The colors come from the theme's file colors. */
function code(g: Brush, scene: Scene, text: string, x: number, y: number, size: number): void {
  const { colors } = scene.theme;
  const shade = (index: number) => colors.files[index % colors.files.length] as string;
  for (const token of text.matchAll(TOKENS)) {
    const [whole, comment, string, number, word, space] = token;
    if (space) continue;
    const next = text[token.index + whole.length];
    const color = comment ? colors.mutedOnPanel
      : string ? shade(2)
      : number ? shade(3)
      : word ? (WORDS.has(word) ? shade(1) : next === "(" ? shade(0) : /^[A-Z]/.test(word) ? shade(4) : colors.onPanel)
      : /█/.test(whole) ? colors.onPanel
      : colors.mutedOnPanel;
    write(g, scene, whole, x + token.index * size * 0.6, y, { size, color, scenery: true });
  }
}

/**
 * Bars in place of code, for a file whose text the transcript does not have.
 * The same file always has the same bars, and `from` scrolls through them.
 */
function bars(g: Brush, theme: Theme, path: string, area: Box, row: number, from: number, total: number, alpha: number): void {
  const { colors } = theme;
  const rng = createRng(hash(path));
  let depth = 0;
  for (let index = 0; index < Math.min(total, 400); index++) {
    const [turn, blank, parts] = [rng(), rng(), 1 + Math.floor(rng() * 4)];
    depth = clamp(depth + (turn < 0.25 ? 1 : turn > 0.72 ? -1 : 0), 0, 4);
    let x = area.x + depth * row * 0.8;
    const y = area.y + (index - from + 0.5) * row;
    for (let piece = 0; piece < parts; piece++) {
      const width = rng.between(1, 6.5) * row;
      const color = rng.pick([colors.onPanel, colors.mutedOnPanel, ...colors.files.slice(0, 5)]);
      if (blank > 0.14 && y > area.y && y < area.y + area.h - row * 0.3 && x + width < area.x + area.w) fill(g, { x, y: y - row * 0.17, w: width, h: row * 0.34 }, fade(color, alpha));
      x += width + row * 0.4;
    }
  }
}

/** Rows without text, marked the way editors do it. */
export function blank(g: Brush, scene: Scene, area: Box, y: number, row: number, size: number): void {
  for (let at = y + row / 2; at < area.y + area.h - row * 0.3; at += row) write(g, scene, "~", area.x + 16, at, { size, color: shades(scene.theme).faint, scenery: true });
}

/** An open file that is being looked at. `p` moves down through it. */
export function reading(g: Brush, scene: Scene, area: Box, path: string, lines: number, p: number, active: boolean): void {
  const row = 34;
  const visible = Math.floor(area.h / row);
  const total = clamp(Math.round(lines), 3, 400);
  const from = Math.max(0, Math.min(total - visible, 60)) * easeInOut(p);
  g.save();
  g.beginPath();
  g.rect(area.x, area.y, area.w, area.h);
  g.clip();
  const gutter = 70;
  const cursor = easeInOut(p) * (Math.min(total, visible) - 1);
  if (active) fill(g, { x: area.x, y: area.y + cursor * row, w: area.w, h: row }, fade(scene.theme.colors.look, 0.16));
  // The lines come in from the top, quickly, as when a file opens.
  bars(g, scene.theme, path, { ...area, x: area.x + gutter, w: area.w - gutter, h: area.h * easeOut(p / 0.25) }, row, from, total, active ? 0.62 : 0.4);
  for (let at = 0; at < Math.min(visible, total); at++) {
    const away = Math.abs(Math.round(at - cursor));
    write(g, scene, String(away), area.x + gutter - 18, area.y + (at + 0.5) * row, { size: 20, color: shades(scene.theme).faint, align: "right", scenery: true });
  }
  if (total < visible) blank(g, scene, area, area.y + total * row, row, 22);
  g.restore();
}

/**
 * An edit as it happens in an editor: the old lines are selected and vanish,
 * and the new ones stream in at the cursor. Line numbers count from the
 * cursor, as the transcript does not say where in the file it is. What the
 * storyboard leaves out is folded.
 *
 * @param k how much of the edit has been written, from 0 to 1.
 * @param most largest text size.
 */
export function editing(g: Brush, scene: Scene, area: Box, { path, lines, added }: Edited, k: number, most = 34): void {
  const { theme } = scene;
  const { colors } = theme;
  const tone = shades(theme);
  const gutter = 78;
  const longest = Math.max(30, ...lines.map((line) => line.text.length));
  const size = clamp(Math.min((area.w - gutter - 40) / ((longest + 1) * 0.6), area.h / ((lines.length + 1.6) * 1.5)), 18, most);
  const row = size * 1.5;
  g.save();
  g.beginPath();
  g.rect(area.x, area.y, area.w, area.h);
  g.clip();
  const rest = added - lines.filter((line) => line.op === "+").length;
  if (lines.length === 0) {
    const total = Math.max(1, Math.min(added, Math.floor(area.h / row)) * k);
    fill(g, { x: area.x, y: area.y, w: area.w, h: total * row }, fade(colors.good, 0.1));
    fill(g, { x: area.x, y: area.y, w: 7, h: total * row }, colors.good);
    bars(g, theme, path, { ...area, x: area.x + gutter, w: area.w - gutter, h: total * row }, row, 0, added, 0.62);
    blank(g, scene, area, area.y + total * row, row, size);
    g.restore();
    return;
  }
  const progress = streamLines(lines, k);
  const current = progress.findIndex((done) => done < 1);
  const at = current < 0 ? lines.findLastIndex((line) => line.op !== "-") : current;
  let y = area.y + 8;
  let cursor: Point | undefined;
  const heights = lines.map((line, index) => {
    const done = progress[index] as number;
    return line.op === "-" ? 1 - easeInOut(part(done, 0.5, 1)) : line.op === "+" ? easeOut(done / 0.12) : 1;
  });
  for (const [index, line] of lines.entries()) {
    const height = (heights[index] as number) * row;
    if (height < 1) continue;
    const middle = y + height / 2;
    const color = line.op === "+" ? colors.good : colors.bad;
    if (line.op !== " ") {
      fill(g, { x: area.x, y, w: area.w, h: height }, fade(color, line.op === "+" ? 0.1 : 0.22));
      fill(g, { x: area.x, y, w: 7, h: height }, color);
    } else if (index === at) fill(g, { x: area.x, y, w: area.w, h: height }, tone.bar);
    g.save();
    g.beginPath();
    g.rect(area.x, y, area.w, height);
    g.clip();
    const away = heights.slice(Math.min(index, at), Math.max(index, at)).filter((value) => value > 0.5).length;
    write(g, scene, String(away), area.x + gutter - 20, middle, { size: size * 0.8, color: index === at ? colors.agent : tone.faint, align: "right", scenery: true });
    const text = line.op === "+" ? streamed(line.text, progress[index] as number) : line.text;
    code(g, scene, text, area.x + gutter, middle, size);
    g.restore();
    if (index === at) cursor = { x: area.x + gutter + text.length * size * 0.6, y: middle };
    y += height;
  }
  if (rest > 0) {
    const folded = Math.round(rest * k);
    if (folded > 0) {
      fill(g, { x: area.x, y, w: area.w, h: row }, tone.bar);
      fill(g, { x: area.x, y, w: 7, h: row }, colors.good);
      write(g, scene, `+-- ${folded}`, area.x + gutter, y + row / 2, { size: size * 0.9, color: colors.mutedOnPanel, scenery: true });
    }
    y += row;
  }
  blank(g, scene, area, y, row, size);
  if (cursor) {
    const busy = k > 0 && k < 1;
    if (busy) glow(g, cursor, size * 3.5, colors.agent, 0.5);
    g.globalAlpha = busy || scene.t % 1 < 0.55 ? 1 : 0.25;
    fill(g, { x: cursor.x + 2, y: cursor.y - size * 0.6, w: size * 0.6, h: size * 1.2 }, colors.agent);
  }
  g.restore();
}
