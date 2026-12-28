import { expect, test } from "vitest";
import type { Step, Storyboard } from "@ekonte/schema";
import { dawn, Film, type World } from "@ekonte/stage";

/** Files side by side, as tall as they have lines. */
const row: World = {
  layout: (files) => files.map((_, index) => ({ x: index * 100, y: 0, w: 80, h: 0 })),
  box: ({ x, w }, lines) => ({ x, y: -lines, w, h: lines }),
  zoom: { near: 2, far: 0.1 },
  backdrop() {},
  files() {},
  agent() {},
};

const run = (ok: boolean) => ({ action: "run", data: { command: "npm test", class: "test", ok, exit: null, output: [] } });
const edit = (path: string, over: object = {}) => ({ action: "edit", data: { path, added: 50, removed: 0, lines: [], ...over } });
const film = (steps: object[], over: object = {}) =>
  new Film({ size: "16:9", theme: dawn, board: { seed: 1, ...over, steps: steps.map((step, index) => ({ id: `s${index}`, agent: "main", seconds: 1, ...step })) as Step[] } as Storyboard }, row);

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("a moment does not depend on the moments looked at before", () => {
  const steps = [edit("a.ts", { created: true }), run(false), edit("b.ts"), run(true)];
  const [jumping, fresh] = [film(steps), film(steps)];
  for (const t of [3.7, 0.2, 2.9, 1.1]) jumping.at(t);
  expect(plain(jumping.at(2.4))).toEqual(plain(fresh.at(2.4)));
});

test("a created file appears with its edit and grows to its size", () => {
  const made = film([run(true), edit("a.ts", { created: true }), run(true)]);
  expect(made.at(0.9).file("a.ts")).toMatchObject({ born: 0, lines: 0 });
  expect(made.at(3).file("a.ts")).toMatchObject({ born: 1, lines: 50 });
});

test("a failing check marks what changed, until it is edited or the check passes", () => {
  const story = film([edit("a.ts"), edit("b.ts"), run(false), edit("a.ts"), run(true)]);
  const bad = (t: number) => ["a.ts", "b.ts"].map((path) => Math.round(story.at(t).file(path)?.bad ?? -1));
  expect(bad(2.1)).toEqual([0, 0]);
  expect(bad(2.95)).toEqual([1, 1]);
  expect(bad(4.4)).toEqual([0, 1]);
  expect(bad(4.95)).toEqual([0, 0]);
});

test("it gets darker while a check is failing", () => {
  const story = film([edit("a.ts"), run(false), run(false), run(true)]);
  const calm = film([edit("a.ts"), run(true), run(true), run(true)]);
  expect(story.at(2.5).light).toBeLessThan(calm.at(2.5).light);
  expect(story.at(4).light).toBeCloseTo(1);
});

test("the agent is at the file it works on, and the file is in the frame", () => {
  const story = film([edit("a.ts"), edit("b.ts"), edit("c.ts")]);
  for (const [index, path] of ["a.ts", "b.ts", "c.ts"].entries()) {
    const scene = story.at(index + 0.8);
    const { view } = scene.file(path)!;
    expect(scene.agents[0]?.x).toBeCloseTo(view.x + view.w / 2);
    expect(view.x).toBeGreaterThan(0);
    expect(view.x + view.w).toBeLessThan(1920);
  }
});

test("files of the repo stand there from the start, at their own size", () => {
  const story = film([edit("a.ts", { created: true })], { repo: [{ path: "a.ts", lines: 20 }, { path: "b.ts", lines: 70 }] });
  expect(story.at(0).files.map(({ path, lines, born }) => [path, lines, born])).toEqual([["a.ts", 20, 1], ["b.ts", 70, 1]]);
  expect(story.at(1.1).file("a.ts")?.lines).toBe(70);
});

test("work that ended well leaves nothing broken in the last picture", () => {
  const end = (ok: boolean) => film([edit("a.ts"), run(false), { action: "end", seconds: 2, data: { ok, files: 1, added: 50, removed: 0 } }]).at(4).file("a.ts")?.bad;
  expect(end(true)).toBe(0);
  expect(end(false)).toBeCloseTo(1);
});
