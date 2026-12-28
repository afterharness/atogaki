import type { DiffLine } from "@ekonte/schema/browser";
import { each, letters, shortPath, text, type Timeline } from "@ekonte/stage";

/** A file name strip across the top of a scene. */
export const header = (path: string, note = "") =>
  `<div class="head"><span class="head-path">${text(shortPath(path, note ? 24 : 32))}</span><span class="head-note">${note}</span></div>`;

/** `+38 −4`, colored. */
export const delta = (added: number, removed: number) =>
  `<b class="plus">+${added}</b>${removed > 0 ? ` <b class="minus">−${removed}</b>` : ""}`;

/**
 * Code size for a block of lines: as large as its longest line and its height
 * allow, and never below the 36 px that stays readable on a phone.
 */
export function codeSize(lines: { text: string }[], height = 460, largest = 60): string {
  const longest = Math.max(1, ...lines.map((line) => line.text.length));
  const size = Math.max(36, Math.min(largest, Math.floor(760 / (longest * 0.602)), Math.floor(height / (lines.length * 1.4))));
  return `--code:${size}px`;
}

/** Diff lines as rows of code. `typed` splits them for typing out. */
export const codeRows = (lines: DiffLine[], typed = false) =>
  each(
    lines,
    (line) =>
      `<div class="row ${line.op === "+" ? "add" : line.op === "-" ? "del" : "ctx"}">${typed && line.op === "+" ? letters(line.text) : text(line.text) || "&nbsp;"}</div>`,
  );

/** Shakes elements for a moment, always the same way. */
export function shake(tl: Timeline, targets: gsap.TweenTarget, at: number, force = 14): void {
  const steps = [1, -0.9, 0.7, -0.6, 0.4, -0.2, 0];
  for (const [index, step] of steps.entries()) {
    tl.to(targets, { x: step * force, y: -step * force * 0.4, duration: 0.045, ease: "none" }, at + index * 0.045);
  }
}

/** Reveals letters one by one over `length` seconds. */
export function type(tl: Timeline, chars: HTMLElement[], at: number, length: number): void {
  if (chars.length === 0) return;
  tl.set(chars, { opacity: 0 }, 0);
  tl.to(chars, { opacity: 1, duration: 0.01, stagger: length / chars.length }, at);
}

/** Counts a number up inside an element. */
export function roll(tl: Timeline, element: HTMLElement | undefined, to: number, at: number, length: number): void {
  if (!element) return;
  const counter = { value: 0 };
  const show = () => (element.textContent = Math.round(counter.value).toLocaleString("en-US"));
  show();
  tl.to(counter, { value: to, duration: length, ease: "power2.out", onUpdate: show }, at);
}

/** Styles shared by the core scenes. */
export const SHARED_CSS = `
.panel{border:5px solid var(--ink)}
.head{position:absolute;left:0;right:0;top:0;height:60px;display:flex;justify-content:space-between;align-items:center;font:500 32px/60px var(--font-code);color:var(--muted);white-space:nowrap}
.dark .head{color:var(--muted-on-dark)}
.head b{font-weight:800}
.plus{color:var(--good)}.minus{color:var(--bad)}
.dark .plus{color:var(--good-on-dark)}.dark .minus{color:var(--bad-on-dark)}
.rows{position:absolute;left:0;right:0;top:78px}
.row{font:500 var(--code,36px)/1.4 var(--font-code);white-space:pre;height:1.4em;position:relative}
.row.ctx{color:var(--muted)}.dark .row.ctx{color:var(--muted-on-dark)}
.row.add{color:var(--good)}.dark .row.add{color:var(--good-on-dark)}
.row.del{color:var(--bad)}.dark .row.del{color:var(--bad-on-dark)}
.stamp{position:absolute;border:12px solid currentColor;font:400 120px/1 var(--font-display);padding:18px 30px;letter-spacing:-.02em;white-space:nowrap}
.stamp.bad{color:var(--bad)}.stamp.good{color:var(--good)}
.dark .stamp.bad{color:var(--bad-on-dark)}.dark .stamp.good{color:var(--good-on-dark)}
.big{font:400 220px/.86 var(--font-display);letter-spacing:-.05em}
.label{font:600 36px/1.2 var(--font-body)}
svg{position:absolute;overflow:visible}
`;
