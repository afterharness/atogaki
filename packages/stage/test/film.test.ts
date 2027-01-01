import { expect, test } from "vitest";
import type { DiffLine, Step, Storyboard } from "@atogaki/schema";
import { besideFile, dawn, Film, FRAMES, panel, safeArea, safeBottom, stripRoom, type World } from "@atogaki/stage";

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
const film = (steps: object[], over: object = {}, world = row) =>
  new Film({ size: "16:9", theme: dawn, board: { seed: 1, ...over, steps: steps.map((step, index) => ({ id: `s${index}`, agent: "main", seconds: 1, ...step })) as Step[] } as Storyboard }, world);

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

test("the scene tells what the film is busy with, and since when", () => {
  const story = film([{ action: "prompt", data: { text: "Go" } }, { ...edit("a.ts"), phase: "change" }, { ...edit("b.ts"), phase: "change" }, { ...run(true), phase: "verify" }, { action: "end", data: { ok: true, files: 2, added: 2, removed: 0 } }]);
  expect(story.at(0.5).phase).toBeUndefined();
  expect(story.at(2.5).phase).toMatchObject({ name: "change", age: 1.5 });
  expect(story.at(3.25).phase).toMatchObject({ name: "verify", age: 0.25 });
  expect(story.at(4.5).phase?.name).toBe("verify");
  // Storyboards from before steps had a phase still play.
  expect(film([edit("a.ts"), run(true)]).at(1.5).phase).toBeUndefined();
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

test("a scrolling world keeps the file in use in view, and makes room for new files", () => {
  const list: World = {
    ...row,
    layout: (files) => files.map((_, index) => ({ x: 0, y: index * 100, w: 80, h: 100 })),
    arrange(_files, born, places) {
      let y = 0;
      return places.map((place, index) => ({ ...place, y: (y += 100 * (born[index] ?? 1)) - 100 * (born[index] ?? 1) }));
    },
    box: (place) => place,
    scroll: { top: 50, bottom: 50 },
  };
  const repo = Array.from({ length: 30 }, (_, index) => ({ path: `f${index}.ts`, lines: 10 }));
  const story = film([edit("new.ts", { created: true }), edit("f29.ts"), edit("new.ts")], { repo }, list);
  const y = (path: string, t: number) => story.at(t).file(path)?.view.y ?? NaN;
  expect(y("new.ts", 0)).toBeCloseTo(50);
  expect(y("f29.ts", 1.95)).toBeGreaterThan(0);
  expect(y("f29.ts", 1.95)).toBeLessThan(1080);
  expect(story.at(0).file("f29.ts")?.place.y).toBe(story.at(0).file("new.ts")?.place.y);
  expect(story.at(2).file("f29.ts")?.place.y).toBeGreaterThan(story.at(2).file("new.ts")?.place.y ?? NaN);
});

test("a world that plans a course decides where agents, files, and the camera are", () => {
  const seen: string[] = [];
  const course: World = {
    ...row,
    course: ({ stops }) => {
      seen.push(...stops.map(({ path, kind, step }) => `${step} ${kind} ${path}`));
      return { agent: (_, t) => ({ x: t * 100, y: 0 }), place: (file, t) => ({ x: file.index * 50 + t * 100, y: 0, w: 10, h: 10 }), camera: (t) => ({ x: t * 100, y: 0, zoom: 1 }) };
    },
  };
  const story = film([edit("a.ts"), { ...run(true), also: [{ path: "b.ts", added: 1, removed: 0 }] }], { repo: [{ path: "c.ts", lines: 9 }] }, course);
  expect(seen).toEqual(["0 edit a.ts", "1 also b.ts"]);
  const scene = story.at(1.5);
  expect(scene.camera).toEqual({ x: 150, y: 0, zoom: 1 });
  expect(scene.agents[0]).toMatchObject({ x: 960, y: 540, moving: true });
  expect(scene.file("b.ts")?.place.x).toBe(200);
  expect(scene.files.filter((file) => file.idle).map((file) => file.path)).toEqual(["c.ts"]);
});

const team = (...ids: string[]) => ({ action: "spawn", data: { agents: ids.map((id) => ({ id, name: `job ${id}` })) } });

test("a team is seen as a whole, also those the film does not follow", () => {
  const story = film([
    team("x", "y"),
    { ...edit("a.ts"), agent: "x", seconds: 2, meanwhile: [{ agent: "y", action: "read", text: "b.ts" }, { agent: "y", action: "edit", text: "b.ts", added: 7 }] },
    { ...run(true), agent: "x" },
    { ...run(true), seconds: 3 },
  ]);
  const crew = (t: number) => story.at(t).crew;
  expect(crew(0.2)).toBeUndefined();
  expect(crew(1.5)?.members.map(({ id, now }) => [id, now?.action, now?.text])).toEqual([["x", "edit", "a.ts"], ["y", "read", "b.ts"]]);
  expect(crew(2.9)?.members[1]).toMatchObject({ now: { action: "edit", text: "b.ts" } });
  expect(crew(3.4)?.members.map(({ done, added }) => [Math.round(done), Math.round(added)])).toEqual([[0, 50], [1, 7]]);
  expect(crew(3.4)?.presence).toBe(1);
  expect(crew(6)).toBeUndefined();
});

test("one subagent alone has no overview", () => {
  const story = film([team("x"), { ...edit("a.ts"), agent: "x" }]);
  expect(story.at(1.5).crew).toBeUndefined();
  expect(story.at(1.5).inset).toBe(0);
});

test("edits at the same time share the room for code, and others keep all of it", () => {
  const code = { lines: [{ op: "+", text: "x" }] };
  const story = film([team("x", "y"), { ...edit("a.ts", code), agent: "x" }, { ...edit("b.ts", code), agent: "y" }, { ...edit("c.ts", code) }]);
  const scene = story.at(1.5);
  const [a, b] = [story.boardFor(1, scene), story.boardFor(2, scene)];
  expect((a?.x ?? 0) + (a?.w ?? 0)).toBeLessThan(b?.x ?? 0);
  expect(a?.y).toBeGreaterThanOrEqual(scene.inset);
  expect(story.boardFor(0, scene)).toBeUndefined();
});

test("the overview of a large team leaves most of a square frame to the film", () => {
  const share = (size: "16:9" | "1:1", count: number) => stripRoom(FRAMES[size], count) / FRAMES[size].height;
  expect(share("1:1", 6)).toBeLessThan(0.15);
  expect(share("1:1", 6)).toBeLessThan(share("16:9", 6));
  // Two subagents have room for what each is doing.
  expect(stripRoom(FRAMES["1:1"], 2)).toBe(stripRoom(FRAMES["16:9"], 2));
});

test("an upright frame keeps panels, the overview, and the file at work in its safe part", () => {
  const frame = FRAMES["9:16"];
  const { safe } = frame;
  const code = { lines: Array.from({ length: 40 }, () => ({ op: "+", text: "const total = sum(values);" })) };
  const steps = [edit("a.ts", code), edit("b.ts"), team("x", "y", "z"), { ...edit("c.ts", code), agent: "x", seconds: 2 }];
  const story = new Film({ size: "9:16", theme: dawn, board: { seed: 1, steps: steps.map((step, index) => ({ id: `s${index}`, agent: "main", seconds: 1, ...step })) as Step[] } as Storyboard }, row);
  const alone = story.at(0.9);
  expect(alone.inset).toBe(safe.y);
  expect(story.at(4).inset).toBe(stripRoom(frame, 3));
  for (const [t, path] of [[0.9, "a.ts"], [4.5, "c.ts"]] as const) {
    const scene = story.at(t);
    const file = scene.file(path)!;
    const { w, h } = panel(scene, code.lines as DiffLine[]);
    const at = besideFile(scene, file, { w, h });
    expect(at.x).toBeGreaterThanOrEqual(safe.x);
    expect(at.y + h).toBeLessThanOrEqual(safe.y + safe.h);
    // The code is below the file, and not over it.
    expect(file.view.y + file.view.h * 0.45).toBeLessThan(at.y);
    expect(file.view.y + file.view.h * 0.45).toBeGreaterThan(scene.inset);
  }
});

test("everything in a wide or square frame is safe", () => {
  for (const frame of [FRAMES["16:9"], FRAMES["1:1"]]) {
    expect(frame.safe).toEqual({ x: 0, y: 0, w: frame.width, h: frame.height });
    expect(safeArea(frame)).toEqual({ x: 36, y: 36, w: frame.width - 72, h: frame.height - 72 });
    expect(safeBottom(frame, 60)).toBe(frame.height - 60);
  }
});

test("the camera goes closer when a team takes turns", () => {
  const repo = Array.from({ length: 30 }, (_, index) => ({ path: `f${index}.ts`, lines: 40 }));
  const steps = [team("x", "y", "z"), { ...edit("f3.ts"), agent: "x", seconds: 4 }, { ...edit("f9.ts"), agent: "y", seconds: 4 }];
  const zoom = (over: object) => film(steps, { repo, ...over }).at(4).camera.zoom;
  expect(zoom({ inTurn: true })).toBeGreaterThan(zoom({}) * 1.3);
});
