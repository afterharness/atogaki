import { expect, test } from "vitest";
import { dawn, write, type Brush, type Scene } from "@atogaki/stage";

/** Writes a text and returns every point and color that was drawn. */
function drawn(text: string, t: number, line = 0): string {
  const calls: unknown[] = [];
  const g = new Proxy({} as Record<string, unknown>, {
    get: (_, name) => (name === "measureText" ? (part: string) => ({ width: part.length * 12 }) : (...parts: unknown[]) => void calls.push([name, ...parts])),
    set: (_, name, value) => (calls.push([name, value]), true),
  });
  write(g as unknown as Brush, { theme: dawn, t } as Scene, text, 0, 0, { size: 20, color: dawn.colors.onPanel, line });
  return JSON.stringify(calls);
}

test("hidden text looks the same whenever a moment is drawn, and moves with time", () => {
  expect(drawn("████ ██████", 1.3)).toBe(drawn("████ ██████", 1.3));
  expect(drawn("████ ██████", 1.3)).not.toBe(drawn("████ ██████", 1.9));
});

test("lines of the same length can be told apart, and nothing hidden is drawn as letters", () => {
  expect(drawn("██████", 0, 1)).not.toBe(drawn("██████", 0, 2));
  expect(drawn("██████", 0)).not.toContain("fillText");
  expect(drawn("██.ts", 0)).toContain('["fillText",".ts"');
});
