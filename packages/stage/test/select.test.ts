import { describe, expect, test } from "vitest";
import { seedsOf, type Step, type Storyboard } from "@atogaki/schema";
import { createRng, defineAnimation, definePack, fits, selectAnimations, shortName, typeOnly, type Animation } from "@atogaki/stage";

const animation = (id: string, over: Partial<Animation<"run">> = {}) => defineAnimation<"run">({ id, handles: "run", draw() {}, ...over });

const step = (over: object = {}, data: object = {}): Step =>
  ({ id: "s", agent: "main", action: "run", seconds: 1, data: { command: "npm test", class: "test", ok: false, exit: 1, output: [], ...data }, ...over }) as Step;

const board = (steps: Step[], over: Partial<Storyboard> = {}) => ({ seed: 1, steps, ...over }) as Storyboard;
const ids = (list: (Animation | null)[]) => list.map((item) => item?.id ?? null);

test("an animation needs its action, time, condition, and data", () => {
  expect(fits(animation("a"), step())).toBe(true);
  expect(fits(animation("a", { min: 2 }), step())).toBe(false);
  expect(fits(animation("a", { when: { class: "build" } }), step())).toBe(false);
  expect(fits(animation("a", { when: { class: "test", ok: false } }), step())).toBe(true);
  expect(fits(animation("a", { needs: ["output"] }), step())).toBe(false);
  expect(fits(animation("a", { needs: ["output"] }), step({}, { output: ["x"] }))).toBe(true);
  expect(fits(animation("a", { spotlight: true }), step())).toBe(false);
  expect(fits(animation("a", { spotlight: true }), step({ spotlight: true }))).toBe(true);
});

const core = definePack({ id: "core", name: "Core", animations: ["a", "b", "c", "d"].map((id) => animation(`core/${id}`)) });
const extra = definePack({ id: "extra", name: "Extra", animations: [animation("extra/x"), animation("extra/fail", { when: { ok: false } })] });
const many = (n: number) => Array.from({ length: n }, () => step());

test("the same seed picks the same animations, and other seeds differ", () => {
  const pick = (seed: number) => ids(selectAnimations(board(many(8), { seed }), [core])).join();
  expect(pick(5)).toEqual(pick(5));
  expect(new Set([1, 2, 3, 4, 5].map(pick)).size).toBeGreaterThan(1);
});

test("animations take turns", () => {
  for (let seed = 0; seed < 20; seed++) expect(new Set(ids(selectAnimations(board(many(12), { seed }), [core]))).size).toBe(4);
});

test("the core pack fills in only what the main pack lacks", () => {
  const picked = ids(selectAnimations(board([...many(6), step({ action: "read", data: { paths: ["a"], total: 1 } })]), [extra, core]));
  expect(picked.slice(0, 6).every((id) => id?.startsWith("extra/"))).toBe(true);
  expect(picked[6]).toBeNull();
});

test("the turning point gets the animation made for it", () => {
  const special = definePack({ id: "p", name: "P", animations: [animation("p/a"), animation("p/special", { spotlight: true })] });
  for (let seed = 0; seed < 20; seed++) expect(ids(selectAnimations(board([step({ spotlight: true })], { seed }), [special]))).toEqual(["p/special"]);
});

test("abstract mode has animations of its own, and leaves out those about reading", () => {
  const pack = definePack({ id: "p", name: "P", animations: [animation("p/both"), animation("p/light", { abstract: true }), animation("p/code", { abstract: false })] });
  const pick = (mode: Storyboard["mode"]) => ids(selectAnimations(board(many(40), { mode }), [pack]));
  expect(new Set(pick("public"))).toEqual(new Set(["p/both", "p/code"]));
  expect(new Set(pick("abstract"))).toEqual(new Set(["p/both", "p/light"]));
});

describe("a list of animations", () => {
  const pick = (animations: string[], packs = [extra, core]) => new Set(ids(selectAnimations(board(many(20), { animations }), packs)));

  test("limits the choice to what it names, also from the core pack", () => {
    expect(pick(["extra/x", "core/b"])).toEqual(new Set(["extra/x", "core/b"]));
    expect(pick(["core/*"])).toEqual(new Set(["core/a", "core/b", "core/c", "core/d"]));
  });

  test("can leave animations out", () => {
    expect(pick(["!core/a", "!core/b"], [core])).toEqual(new Set(["core/c", "core/d"]));
    expect(pick(["!core/*"], [core])).toEqual(new Set([null]));
  });

  test("says nothing about actions it does not mention", () => {
    const read = defineAnimation<"read">({ id: "core/read", handles: "read", draw() {} });
    const packs = [definePack({ ...core, animations: [...core.animations, read] })];
    const steps = [step(), step({ action: "read", data: { paths: ["a"], total: 1 } })];
    expect(ids(selectAnimations(board(steps, { animations: ["core/a"] }), packs))).toEqual(["core/a", "core/read"]);
  });
});

test("random streams depend only on their seeds", () => {
  expect(createRng(1, 2)()).toBe(createRng(1, 2)());
  expect(createRng(1, 2)()).not.toBe(createRng(1, 3)());
});

test("names that say little bring their folder", () => {
  expect(shortName("src/limiter.ts")).toBe("limiter.ts");
  expect(shortName("packages/codex/src/index.ts")).toBe("codex/index.ts");
  expect(shortName("index.ts")).toBe("index.ts");
});

test("labels keep only the type of a hidden file, and lists its name", () => {
  expect(typeOnly("███/██████.ts  +64 −2")).toBe(".ts  +64 −2");
  expect(typeOnly("██████  +4")).toBe("██████  +4");
  expect(typeOnly("limiter.ts  +4")).toBe("limiter.ts  +4");
  expect(shortName("███/██████.ts")).toBe("██████.ts");
});

describe("when a step is deleted", () => {
  const steps = Array.from({ length: 12 }, (_, index) => step({ id: `s${index + 1}` }));

  test("steps that name their animation all keep it", () => {
    const before = ids(selectAnimations(board(steps), [core]));
    const pinned = steps.map((item, index) => ({ ...item, animation: before[index] }) as Step);
    expect(ids(selectAnimations(board(pinned.filter((_, index) => index !== 4)), [core]))).toEqual(before.filter((_, index) => index !== 4));
  });

  test("the others keep the numbers that their choices come from", () => {
    expect(seedsOf(steps.filter((_, index) => index !== 4))).toEqual([0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe("a step that names its animation", () => {
  const pick = (over: object, more: Partial<Storyboard> = {}, packs = [extra, core]) => ids(selectAnimations(board([step({ id: "s1", ...over })], more), packs))[0];

  test("gets it, from any pack in use and whatever the list says", () => {
    for (let seed = 0; seed < 10; seed++) {
      expect(pick({ animation: "core/c" }, { seed })).toBe("core/c");
      expect(pick({ animation: "core/c" }, { seed, animations: ["!core/c"] })).toBe("core/c");
    }
  });

  test("gets another when that one is missing, does not suit it, or shows what abstract mode hides", () => {
    const pack = definePack({ id: "p", name: "P", animations: [animation("p/any"), animation("p/slow", { min: 5 }), animation("p/code", { abstract: false })] });
    expect(pick({ animation: "p/none" }, {}, [pack])).toMatch(/^p\/(any|code)$/);
    expect(pick({ animation: "p/slow" }, {}, [pack])).toMatch(/^p\/(any|code)$/);
    expect(pick({ animation: "p/code" }, { mode: "abstract" }, [pack])).toBe("p/any");
  });
});
