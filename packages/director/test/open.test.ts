import { expect, test } from "vitest";
import { duration, parseStoryboard, schedule, type Step, type Storyboard } from "@atogaki/schema";
import { applyEdits, direct, momentOf, openOf, toAbstract, withOpen } from "@atogaki/director";
import { edit, prompt, run, sessionOf } from "./helpers.js";

const check = (id: string, ok: boolean, over: object = {}) => ({ id, agent: "main", action: "run", seconds: 1, data: { command: "npm test", class: "test", ok, exit: ok ? 0 : 1, output: ok ? [] : ["expected 1, got 2"] }, ...over });
const change = (id: string, over: object = {}) => ({ id, agent: "main", action: "edit", seconds: 1, data: { path: "src/secret.ts", added: 3, removed: 1, lines: [] }, ...over });
const end = { id: "end", agent: "main", action: "end", seconds: 2, data: { ok: true, files: 1, added: 3, removed: 1 } };
const board = (...steps: object[]): Storyboard =>
  parseStoryboard(JSON.stringify({ v: 2, title: "T", source: { harness: "pi" }, mode: "public", score: 1, tier: "spark", cut: "standard", seed: 1, pack: "core", steps: [{ id: "p", agent: "main", action: "prompt", seconds: 2, data: { text: "Fix it" } }, ...steps, end] }));
const moment = (...steps: object[]) => momentOf(board(...steps).steps).id;

test("the moment is the failure before the turning point, as long as the film gets past it", () => {
  expect(moment(check("a", false), change("b", { spotlight: true }), check("c", true), check("d", false), change("e"), check("f", true))).toBe("a");
  expect(moment(check("a", false), change("b"), check("c", true), check("d", false), change("e"), check("f", true))).toBe("d");
});

test("without such a failure it is the turning point, and then the result", () => {
  expect(moment(change("a"), change("b", { spotlight: true }), check("c", true))).toBe("b");
  expect(moment(change("a"), check("b", false))).toBe("end");
  expect(moment(check("a", false, { data: { command: "ls", class: "other", ok: false, exit: 1, output: [] } }), check("b", true))).toBe("end");
});

test("a cold open comes before every step and adds no text", () => {
  const plain = board(change("a"));
  const open = withOpen(plain, "any");
  expect(schedule(open).map(({ start }) => start)).toEqual(schedule(plain).map(({ start }) => start + 1.3));
  expect(duration(open)).toBeCloseTo(duration(plain) + 1.3);
  expect(JSON.stringify(open.open)).not.toContain("secret");
});

test("the choice can be taken back, and another opening keeps the moment", () => {
  const plain = board(check("a", false), change("b"), check("c", true));
  const named = withOpen(withOpen(plain, "any"), "core/skyline");
  expect(named.open).toEqual({ seconds: 1.3, step: "a", animation: "core/skyline" });
  expect([openOf(plain), openOf(withOpen(plain, "any")), openOf(named)]).toEqual(["none", "any", "core/skyline"]);
  expect(withOpen(named, "none")).toEqual(plain);
});

test("a new plan has one only when asked, and is no longer for it", () => {
  const work = sessionOf([prompt("Change all of these files now"), ...Array.from({ length: 60 }, (_, index) => edit(`src/f${index}.ts`, 3, 2)), run("npm test", true)]);
  const [plain, open] = [direct(work), direct(work, { open: "any" })];
  expect(plain.open).toBeUndefined();
  expect(direct(work, { open: "none" })).toEqual(plain);
  expect(open.open).toMatchObject({ seconds: 1.3 });
  expect(Math.abs(duration(open) - duration(plain))).toBeLessThan(1.3);
});

test("a cold open whose step is removed shows the best moment that is left", () => {
  const before = withOpen(board(check("a", false), change("b", { spotlight: true }), check("c", true)), "any");
  expect(applyEdits(before, [{ kind: "remove_step", step: "a" }]).open?.step).toBe("b");
  expect(applyEdits(before, [{ kind: "set_look", open: "none" }]).open).toBeUndefined();
  expect(applyEdits(before, [{ kind: "set_look", open: "core/skyline" }]).open).toMatchObject({ step: "a", animation: "core/skyline" });
});

test("abstract mode keeps the moment, and nothing that was typed into it", () => {
  const named = board(check("my secret step", false), change("b"), check("c", true));
  const hidden = toAbstract({ ...named, open: { seconds: 1.3, step: "my secret step", animation: "a secret" } });
  expect(hidden.steps.find(({ id }) => id === hidden.open?.step)?.action).toBe("run");
  expect(JSON.stringify(hidden)).not.toContain("secret");
  expect(toAbstract(withOpen(named, "core/skyline")).open?.animation).toBe("core/skyline");
});
