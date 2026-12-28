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

describe("the mix", () => {
  test("has the film's length, is never too loud, and is the same every time", async () => {
    const ref = await resolvePack("terminal");
    const pack = ref.sounds as Sounds;
    const recordings = await loadRecordings(pack, ref);
    for (const board of [full, bare, tiny]) {
      const make = () => mix(hits(board, pack), pack, duration(board), recordings);
      const [left, right] = make();
      expect(left.length).toBe(Math.ceil(duration(board) * RATE));
      const peak = [left, right].reduce((most, side) => side.reduce((max, x) => Math.max(max, Math.abs(x)), most), 0);
      expect(peak).toBeGreaterThan(0.2);
      expect(peak).toBeLessThan(1);
      expect(wav(make()).equals(wav([left, right]))).toBe(true);
    }
  });
});

test("sounds that name a missing voice are refused", () => {
  expect(() => sounds({ run: [{ voice: "nope" }] })).toThrow(/no voice "nope"/);
  expect(() => sounds({}, { voices: { a: {} } })).toThrow(/no layers and no takes/);
  expect(() => sounds({}, { bed: { voice: "gone" } })).toThrow(/no voice "gone"/);
});
