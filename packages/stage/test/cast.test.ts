import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Step, Storyboard } from "@atogaki/schema";
import { castSteps, defineAnimation, type Animation } from "@atogaki/stage";
import { inspect } from "../src/inspect.js";

const run = (data: object = {}) => ({ command: "npm test", class: "test", ok: true, exit: 0, output: [], ...data });
const board = { seed: 1, steps: [{ id: "s", agent: "main", action: "run", seconds: 2, data: run() }] } as unknown as Storyboard;
const cast = (over: Partial<Animation<"run">>, data: object[] = []) =>
  castSteps(board, [defineAnimation<"run">({ id: "p/a", handles: "run", draw() {}, ...over })], { ids: ["p/a"], data: { run: data as Step["data"][] } });

let errors: string[];
beforeEach(() => {
  errors = [];
  vi.spyOn(console, "error").mockImplementation((text) => void errors.push(text));
  inspect(true);
});
afterEach(() => {
  inspect(false);
  vi.restoreAllMocks();
});

test("an animation keeps the step it is given when that suits it", () => {
  const { board: made, chosen } = cast({ when: { ok: true } });
  expect(chosen[0]?.id).toBe("p/a");
  expect(made.steps[0]).toEqual(board.steps[0]);
});

test("otherwise it gets other data that suits it, or data made to suit it", () => {
  const failed = run({ ok: false, output: ["FAIL"] });
  expect(cast({ when: { ok: false }, needs: ["output"] }, [failed]).board.steps[0]?.data).toEqual(failed);
  expect(cast({ when: { class: "lint" }, spotlight: true }).board.steps[0]).toMatchObject({ spotlight: true, data: { class: "lint", command: "npm test" } });
  expect(errors).toEqual([]);
});

test("an animation for abstract mode gets data without text", () => {
  const animation = defineAnimation<"run">({ id: "p/a", handles: "run", abstract: true, draw() {} });
  const hidden = run({ command: "test" }) as Step["data"];
  expect(castSteps(board, [animation], { ids: ["p/a"], data: {}, hidden: { run: [hidden] } }).board.steps[0]?.data).toEqual(hidden);
});

test("a condition that can never be met is reported", () => {
  cast({ id: "p/a", when: { okay: false } as object });
  cast({ id: "p/a", when: { ok: "no" } as object });
  cast({ id: "p/a", needs: ["lines"] });
  cast({ id: "p/a", min: 9 });
  expect(errors.map((text) => text.replace(/^atogaki: p\/a /, "").slice(0, 34))).toEqual([
    'never plays: "when" has "okay", wh', 'never plays: "ok" is a boolean, an', 'never plays: "needs" has "lines", ', "hardly ever plays: it needs 9 s, a",
  ]);
});
