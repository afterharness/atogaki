import { expect, test } from "vitest";
import { FRAMES, panel, scrolled, wrap, type Scene } from "@atogaki/stage";

const scene = { frame: FRAMES["16:9"], inset: 0 } as Scene;
const code = (count: number, text = "  const total = sum(values);") => Array.from({ length: count }, () => ({ op: "+" as const, text }));

test("prompt panels wrap long paths and masked words without splitting a surrogate pair", () => {
  expect(wrap("fix src/long.ts now", 6)).toEqual(["fix", "src/lo", "ng.ts", "now"]);
  expect(wrap("██████████", 4)).toEqual(["████", "████", "██"]);
  expect(wrap("abc🌱def", 4)).toEqual(["abc", "🌱de", "f"]);
});

test("a panel keeps every line, wraps long ones, and stays inside the frame", () => {
  const long = `call(${Array.from({ length: 20 }, (_, index) => `value${index}`).join(", ")});`;
  for (const frame of Object.values(FRAMES)) {
    const { rows, w, h } = panel({ frame, inset: 0 } as Scene, [...code(30), { op: "+", text: long }]);
    expect(rows.filter((row) => !row.more)).toHaveLength(31);
    expect(rows.slice(30).map((row) => row.text.trim()).join(" ")).toBe(long);
    expect(w).toBeLessThan(frame.width);
    expect(h).toBeLessThan(frame.height);
  }
});

test("a short change does not scroll, and a long one ends at its last row", () => {
  const few = panel(scene, code(6));
  expect(few.visible).toBe(6);
  expect(scrolled(few.rows, few.visible, 1)).toBe(0);
  const many = panel(scene, code(48));
  expect(many.visible).toBeLessThan(48);
  expect(scrolled(many.rows, many.visible, 0)).toBe(0);
  expect(scrolled(many.rows, many.visible, 1)).toBe(48 - many.visible);
});

test("scrolling is smooth and never goes back, also over lines that take no time", () => {
  const lines = [...code(20), ...code(12).map((line) => ({ ...line, op: " " as const })), ...code(20)];
  const { rows, visible } = panel(scene, lines);
  const at = Array.from({ length: 151 }, (_, frame) => scrolled(rows, visible, frame / 150));
  for (const [index, value] of at.slice(1).entries()) {
    expect(value - (at[index] as number)).toBeGreaterThanOrEqual(-1e-9);
    expect(value - (at[index] as number)).toBeLessThan(1.5);
  }
});
