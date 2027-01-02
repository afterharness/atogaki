import { describe, expect, test } from "vitest";
import { duration, parseSounds, type Sounds } from "@atogaki/schema";
import { hits, loadRecordings, openingHits, mix, RATE, resolvePack, sampleBoards, wav } from "@atogaki/render";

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

  test("the city's search stops only on a confirmed zero, even when no paths are given", async () => {
    const { sounds } = await resolvePack("core");
    if (!sounds) throw new Error("missing city sounds");
    const board = sampleBoards("core").full;
    const search = board.steps.find(step => step.action === "search")!;
    const stops = (count: number | null) => {
      const step = { ...search, data: { ...search.data, hits: count, paths: [] } };
      return hits({ ...board, steps: [step] }, sounds).filter(hit => hit.voice === "stop").length;
    };
    expect([stops(null), stops(0), stops(9)]).toEqual([0, 1, 0]);
  });
});

test("a cue with a pace of its own keeps an even beat", () => {
  const list = hits(sampleBoards("core").tiny, sounds({ prompt: [{ voice: "a", follow: "pace", pace: 0.6 }] }));
  expect(list.map((hit) => Number(hit.at.toFixed(3)))).toEqual([0, 0.667, 1.333]);
});

test("a cue can start partway into each file", () => {
  const at = (into: number) => hits(full, sounds({ read: [{ voice: "a", follow: "paths", stretch: true, into }] }))[0];
  expect((at(0.5)?.at ?? 0) - (at(0)?.at ?? 0)).toBeCloseTo(1.4 / 6 / 2);
  expect(at(0.5)?.hold).toBeCloseTo(1.4 / 6 / 2);
});

describe("the mix", () => {
  const films = (["full", "bare", "tiny"] as const).map((film) => ["core", film] as const);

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

describe("a cold open", () => {
  const own = sounds({ run: [{ voice: "a" }] }, { openings: { flash: [{ voice: "b", from: 0.5 }, { voice: "enter", when: { ok: true } }] } });
  const open = { ...tiny, open: { seconds: 1.3, step: tiny.steps[2]!.id } };

  test("is heard before the film, which is only moved back by it", () => {
    expect(openingHits(open, own, "flash")).toMatchObject([{ voice: "b", at: 0.65 }]);
    expect(hits(open, own).map(({ at }) => at)).toEqual(hits(tiny, own).map(({ at }) => at + 1.3));
  });

  test("can be silent", () => {
    expect(openingHits(open, own, "other")).toEqual([]);
    expect(openingHits(open, sounds({}), "flash")).toEqual([]);
  });

  test("has sounds that exist", () => {
    expect(() => sounds({}, { openings: { flash: [{ voice: "nope" }] } })).toThrow(/no voice "nope"/);
  });
});

test("sounds that name a missing voice are refused", () => {
  expect(() => sounds({ run: [{ voice: "nope" }] })).toThrow(/no voice "nope"/);
  expect(() => sounds({}, { voices: { a: {} } })).toThrow(/no layers and no takes/);
  expect(() => sounds({}, { bed: { voice: "gone" } })).toThrow(/no voice "gone"/);
});
