import { each, text, type Timeline } from "@ekonte/stage";

/** An SVG layer covering the whole 764 × 552 canvas. */
export const drawing = (content: string, className = "") =>
  `<svg class="ink ${className}" viewBox="0 0 764 552" width="764" height="552" data-layout-ignore>${content}</svg>`;

/** A line that can be drawn by the pen. All paths share one length of 100. */
export const stroke = (d: string, className = "") => `<path class="pen ${className}" pathLength="100" d="${d}"/>`;

/** A dimension line with arrowheads and end ticks, as measurements are drawn. */
export function dimension(x1: number, y1: number, x2: number, y2: number, className = ""): string {
  const across = y1 === y2;
  const head = (x: number, y: number, way: number) =>
    across ? `M${x + 14 * way} ${y - 8}L${x} ${y}L${x + 14 * way} ${y + 8}` : `M${x - 8} ${y + 14 * way}L${x} ${y}L${x + 8} ${y + 14 * way}`;
  const tick = (x: number, y: number) => (across ? `M${x} ${y - 16}V${y + 16}` : `M${x - 16} ${y}H${x + 16}`);
  return stroke(`M${x1} ${y1}L${x2} ${y2}${head(x1, y1, 1)}${head(x2, y2, -1)}${tick(x1, y1)}${tick(x2, y2)}`, className);
}

/** A revision cloud: the scalloped outline that marks a change on a drawing. */
export function cloud(x: number, y: number, w: number, h: number, className = ""): string {
  const side = (length: number) => Math.max(2, Math.round(length / 52));
  const [nx, ny] = [side(w), side(h)];
  const [dx, dy] = [w / nx, h / ny];
  const arcs = (count: number, x: number, y: number) => `a${Math.hypot(x, y) * 0.56} ${Math.hypot(x, y) * 0.56} 0 0 1 ${x} ${y}`.repeat(count);
  return stroke(`M${x} ${y}${arcs(nx, dx, 0)}${arcs(ny, 0, dy)}${arcs(nx, -dx, 0)}${arcs(ny, 0, -dy)}`, className);
}

/** Draws pen lines one after another. */
export function draw(tl: Timeline, lines: HTMLElement[], at: number, length: number, overlap = 0.5): void {
  if (lines.length === 0) return;
  const each = length / (1 + (lines.length - 1) * (1 - overlap));
  tl.fromTo(lines, { strokeDashoffset: 100.5 }, { strokeDashoffset: 0, duration: each, stagger: each * (1 - overlap), ease: "power1.inOut" }, at);
}

/** Notes lettered onto the sheet, one per line. */
export const notes = (lines: string[], className = "log") => `<div class="${className}">${each(lines, (line) => `<div>${text(line)}</div>`)}</div>`;

/** Bends a beam between supports: a curve sagging by `sag` in the middle. */
export const beam = (sag: number, y = 236) => `M70 ${y}Q382 ${y + sag * 2} 694 ${y}`;
