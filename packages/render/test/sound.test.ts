import { describe, expect, test } from "vitest";
import { duration, parseSounds, type Sounds } from "@ekonte/schema";
import { hits, loadRecordings, mix, RATE, resolvePack, sampleBoards, wav } from "@ekonte/render";

const { full, bare, tiny } = sampleBoards("terminal");
const beep = { layers: [{ wave: "sine", hz: 440, decay: 0.05 }] };
const sounds = (cues: object, rest: object = {}): Sounds => parseSounds(JSON.stringify({ voices: { a: beep, b: beep, enter: beep }, cues, ...rest }));

describe("cues", () => {
  test("typing stays inside its time, ends with enter, and never comes too fast", () => {
    const list = hits({ ...tiny, steps: tiny.steps.slice(0, 1) }, sounds({ prompt: [{ voice: ["a", "b"], enter: "enter", follow: "text", from: 0.25, to: 0.75, every: 0.05 }] }));
    expect(list.length).toBeGreaterThan(2);
    expect(list.at(-1)).toMatchObject({ voice: "enter", at: 1.5 });
    expect(list.every(({ at }) => at >= 0.5 && at <= 1.5)).toBe(true);
    const keys = list.filter(({ voice }) => voice !== "enter");
    for (const [index, key] of keys.slice(1).entries()) {
      expect(key.at - (keys[index]?.at ?? 0)).toBeGreaterThan(0.037);
      expect(key.voice).not.toBe(keys[index]?.voice);
    }
  });

  test("a condition picks the steps, and a list allows any of its values", () => {
    const count = (when: object) => hits(full, sounds({ run: [{ voice: "a", when }] })).length;
    expect(count({ ok: false })).toBe(2);
    expect(count({ ok: true, class: ["test", "build"] })).toBe(2);
  });

  test("a stretched cue lasts as long as each file it follows", () => {
    const list = hits(full, sounds({ read: [{ voice: "a", follow: "paths", stretch: true }] }));
    expect(list[0]?.hold).toBeCloseTo(1.4 / 6);
  });
});

describe("an edit", () => {
  const lines = Array.from({ length: 20 }, (_, index) => ({ op: "+" as const, text: `call${index}()` }));
  const step = full.steps.find((item) => item.action === "edit");
  const enters = (cue: object) => {
    if (step?.action !== "edit") throw new Error("the sample has no edit");
    const board = { ...full, steps: [{ ...step, data: { ...step.data, lines } }] };
    return hits(board, sounds({ edit: [{ voice: "a", enter: "enter", follow: "text", ...cue }] })).filter(({ voice }) => voice === "enter").length;
  };

  test("is heard for the lines that are on screen", () => {
    expect(enters({})).toBe(8);
    expect(enters({ lines: 6 })).toBe(6);
    expect(enters({ lines: 48 })).toBe(20);
  });
});

test("a cue can start partway into each file", () => {
  const at = (into: number) => hits(full, sounds({ read: [{ voice: "a", follow: "paths", stretch: true, into }] }))[0];
  expect((at(0.5)?.at ?? 0) - (at(0)?.at ?? 0)).toBeCloseTo(1.4 / 6 / 2);
  expect(at(0.5)?.hold).toBeCloseTo(1.4 / 6 / 2);
});

describe("the mix", () => {
  const films = ["core", "arcade", "blueprint", "terminal"].flatMap((name) => (["full", "bare", "tiny"] as const).map((film) => [name, film] as const));

  // Mixing is plain arithmetic, so on a busy machine it takes several times as long.
  test.each(films)("of %s, %s, has the film's length, is never too loud, and is the same every time", { timeout: 30_000 }, async (name, film) => {
    const board = sampleBoards(name)[film];
    const ref = await resolvePack(name);
    const pack = ref.sounds as Sounds;
    const recordings = await loadRecordings(pack, ref);
    const make = () => mix(hits(board, pack), pack, duration(board), recordings);
    const [left, right] = make();
    expect(left.length).toBe(Math.ceil(duration(board) * RATE));
    const peak = [left, right].reduce((most, side) => side.reduce((max, x) => Math.max(max, Math.abs(x)), most), 0);
    expect(peak).toBeGreaterThan(0.2);
    expect(peak).toBeLessThan(1);
    expect(wav(make()).equals(wav([left, right]))).toBe(true);
  });
});

test("sounds that name a missing voice are refused", () => {
  expect(() => sounds({ run: [{ voice: "nope" }] })).toThrow(/no voice "nope"/);
  expect(() => sounds({}, { voices: { a: {} } })).toThrow(/no layers and no takes/);
  expect(() => sounds({}, { bed: { voice: "gone" } })).toThrow(/no voice "gone"/);
});
