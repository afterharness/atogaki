import { expect, test } from "vitest";
import type { Step, Storyboard } from "@atogaki/schema";
import { dawn, defineOpening, definePack, momentAt, pickOpening, prepare, wordsOf, type Brush, type FilmData, type OpeningShot, type World } from "@atogaki/stage";

/** A canvas that only writes down what is asked of it. */
function recorder(): { g: Brush; log: string[] } {
  const log: string[] = [];
  const g = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => (key === "measureText" ? (text: string) => ({ width: text.length * 10 }) : key.toString().startsWith("create") ? () => ({ addColorStop() {} }) : (...args: unknown[]) => void log.push(`${String(key)} ${JSON.stringify(args)}`)),
    set: (_, key, value) => (log.push(`${String(key)} = ${typeof value === "object" ? "" : value}`), true),
  });
  return { g: g as unknown as Brush, log };
}

/** Writes the film's own time and light, so that two moments of it can be told apart. */
const world: World = {
  layout: (files) => files.map((_, index) => ({ x: index * 100, y: 0, w: 80, h: 40 })),
  box: (place) => place,
  zoom: { near: 1, far: 1 },
  backdrop: (g, scene) => g.fillText(`t ${scene.t.toFixed(6)} light ${scene.light.toFixed(6)}`, 0, 0),
  files: (g, scene) => g.fillText(JSON.stringify(scene.camera), 0, 0),
  agent() {},
};

const seen: OpeningShot[] = [];
const opening = defineOpening({ id: "core/flash", draw: (g, shot) => (seen.push(shot), g.fillText(`flash ${shot.words}`, 0, 0)), affect: () => ({ shake: 5, lens: { zoom: 2 } }) });
const core = definePack({ id: "core", name: "Core", world, animations: [], openings: [opening] });

const steps = [
  { id: "a", agent: "main", action: "edit", seconds: 1, data: { path: "src/a.ts", added: 5, removed: 2, lines: [] } },
  { id: "b", agent: "main", action: "run", seconds: 2, data: { command: "npm test", class: "test", ok: false, exit: 1, output: ["FAIL a.test.ts", "Error: expected 1"] } },
  { id: "c", agent: "main", action: "end", seconds: 2, data: { ok: true, files: 1, added: 5, removed: 2 } },
] as Step[];
const board = { seed: 1, mode: "public", source: { harness: "pi" }, steps } as unknown as Storyboard;

test("a cold open leaves every frame after it as it would be without one", () => {
  const at = (data: Partial<FilmData>, t: number) => {
    const { g, log } = recorder();
    prepare(g, { board, size: "16:9", theme: dawn, ...data }, [core])(t);
    return log.map((line) => line.replace(/t (\d+\.\d{6})/, "t $1"));
  };
  const open: Partial<FilmData> = { board: { ...board, open: { seconds: 1.3, step: "b" } }, openings: [{ id: "core/flash", step: "b", seconds: 1.3 }] };
  for (const t of [0, 0.5, 2.25, 4.5]) expect(at(open, 1.3 + t)).toEqual(at({}, t));
  // The renderer's own clock can be a hair early, which may not flash the opening's last frame again.
  expect(at(open, 1.2999999)).toEqual(at({}, 0));
});

test("an opening is drawn over the moment that it shows, without the credit", () => {
  const { g, log } = recorder();
  const draw = prepare(g, { board, size: "16:9", theme: dawn, openings: [{ id: "core/flash", step: "b", seconds: 1.3 }] }, [core]);
  seen.length = 0;
  log.length = 0;
  draw(0);
  const text = log.filter((line) => line.startsWith("fillText"));
  expect(text[0]).toContain(`t ${momentAt({ start: 1, end: 3 }, 0).toFixed(6)}`);
  expect(text.at(-1)).toContain("flash Error: expected 1");
  expect(text.join()).not.toContain("Pi");
  expect(seen[0]).toMatchObject({ p: 0, kind: "failure", note: "npm test", tone: dawn.colors.bad });
});

test("the words of a moment are those of its step", () => {
  const [change, failure, end] = steps as [Step, Step, Step];
  expect(wordsOf(change)).toEqual({ words: "a.ts", note: "+5 −2" });
  expect(wordsOf(failure).words).toBe("Error: expected 1");
  expect(wordsOf({ ...failure, data: { ...failure.data, output: [] } } as Step)).toEqual({ words: "npm test", note: "" });
  expect(wordsOf(end).words).toBe("+5 −2");
});

test("the opening comes from the pack, then from the core, and a named one goes first", () => {
  const packs = [{ id: "own", openings: ["x", "y"] }, { id: "core", openings: ["a", "b"] }];
  const pick = (over: object, from = packs, seed = 1, coreJoins?: boolean) => pickOpening({ ...board, seed, open: { seconds: 1.3, step: "b", ...over } }, from, coreJoins);
  const mix = (from = packs, coreJoins?: boolean) => new Set(Array.from({ length: 40 }, (_, seed) => pick({}, from, seed, coreJoins)));
  expect(pickOpening(board, packs)).toBeNull();
  expect(mix()).toEqual(new Set(["own/x", "own/y"]));
  expect(mix([{ id: "old", openings: [] }, packs[1]!])).toEqual(new Set(["core/a", "core/b"]));
  expect(mix(packs, true).size).toBe(4);
  expect(pick({ animation: "core/b" })).toBe("core/b");
  expect(pick({ animation: "own/gone" })).toMatch(/^own\//);
});
