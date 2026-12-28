import { expect, test } from "vitest";
import type { Beat, Storyboard } from "@ekonte/schema";
import { createRng, definePack, defineScene, fits, selectScenes, shortPath, text, type Scene } from "@ekonte/stage";

const scene = (id: string, over: Partial<Scene<"shell">> = {}) =>
  defineScene<"shell">({
    id,
    handles: "shell",
    level: "quiet",
    seconds: { min: 1, ideal: 2, max: 9 },
    build: () => ({ html: "", timeline() {} }),
    ...over,
  });

const beat = (over: object = {}, data: object = {}): Beat =>
  ({
    id: "b",
    action: "shell",
    seconds: 3,
    level: "rich",
    caption: { text: "x", tone: "plain" },
    data: { command: "npm test", class: "test", ok: false, exit: 1, tries: 1, output: [], ...data },
    ...over,
  }) as Beat;

const board = (beats: Beat[], seed = 1) => ({ seed, beats }) as Storyboard;

test("a scene needs its action, level, time, condition, and data", () => {
  expect(fits(scene("a"), beat())).toBe(true);
  expect(fits(scene("a", { level: "rich" }), beat({ level: "standard" }))).toBe(false);
  expect(fits(scene("a", { seconds: { min: 4, ideal: 5, max: 6 } }), beat())).toBe(false);
  expect(fits(scene("a", { when: { class: "build" } }), beat())).toBe(false);
  expect(fits(scene("a", { when: { class: "test", ok: false } }), beat())).toBe(true);
  expect(fits(scene("a", { needs: ["output"] }), beat())).toBe(false);
  expect(fits(scene("a", { needs: ["output"] }), beat({}, { output: ["x"] }))).toBe(true);
});

const core = definePack({ id: "core", name: "Core", scenes: ["a", "b", "c", "d"].map((id) => scene(`core/${id}`)) });

test("the same seed picks the same scenes, and other seeds differ", () => {
  const beats = Array.from({ length: 8 }, () => beat());
  const ids = (seed: number) => selectScenes(board(beats, seed), [core]).map((item) => item.id);
  expect(ids(5)).toEqual(ids(5));
  expect(new Set([1, 2, 3, 4, 5].map((seed) => ids(seed).join())).size).toBeGreaterThan(1);
});

test("scenes are not repeated while others are unused", () => {
  for (let seed = 0; seed < 50; seed++) {
    const picked = selectScenes(board(Array.from({ length: 4 }, () => beat()), seed), [core]);
    for (const [index, item] of picked.entries()) expect(item).not.toBe(picked[index - 1]);
  }
});

test("a pack with one scene falls back to the core for the rest", () => {
  const tiny = definePack({ id: "tiny", name: "Tiny", scenes: [scene("tiny/fail", { when: { ok: false } })] });
  const picked = selectScenes(board([beat(), beat({}, { ok: true })]), [tiny, core]);
  expect(picked[0]?.id).toBe("tiny/fail");
  expect(picked[1]?.id).toMatch(/^core\//);
});

test("the spotlight gets the richest scene that fits", () => {
  const pack = definePack({ id: "p", name: "P", scenes: [scene("p/quiet"), scene("p/rich", { level: "rich" })] });
  for (let seed = 0; seed < 30; seed++) {
    expect(selectScenes(board([beat({ spotlight: true })], seed), [pack])[0]?.id).toBe("p/rich");
  }
});

test("random streams depend only on their seeds", () => {
  expect(createRng(1, 2)()).toBe(createRng(1, 2)());
  expect(createRng(1, 2)()).not.toBe(createRng(1, 3)());
});

test("session text is escaped and hidden text becomes bars", () => {
  expect(text(`<img src="x">`)).toBe("&lt;img src=&quot;x&quot;&gt;");
  expect(text("a ███")).toBe('a <i class="bar" style="width:3ch"></i>');
});

test("long paths keep their end", () => {
  expect(shortPath("src/a.ts")).toBe("src/a.ts");
  expect(shortPath("packages/adapters/src/claude-code/index.ts", 24)).toBe("…/claude-code/index.ts");
});
