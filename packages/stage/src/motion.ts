import type { Timeline } from "./scene.js";

/**
 * Code size for a block of lines: as large as its longest line and its height
 * allow, and never below the 36 px that stays readable on a phone.
 */
export function codeSize(lines: { text: string }[], height = 460, largest = 60): string {
  const longest = Math.max(1, ...lines.map((line) => line.text.length));
  const size = Math.max(36, Math.min(largest, Math.floor(760 / (longest * 0.602)), Math.floor(height / (lines.length * 1.4))));
  return `--code:${size}px`;
}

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
