import { describe, expect, it } from "vitest";
import { duration, onScreenText, Storyboard, type Step } from "@atogaki/schema";
import { applyEdits, LONGEST, sentencesOf, type Edit } from "../src/index.js";

const step = (id: string, action: Step["action"], data: object, more: object = {}) => ({ id, action, agent: "main", seconds: 1, data, ...more });
const change = (id: string, path: string, more: object = {}) => step(id, "edit", { path, added: 1, removed: 1, lines: [] }, more);
const tests = (id: string, ok: boolean, more: object = {}) => step(id, "run", { command: "npm test", class: "test", ok, exit: ok ? 0 : 1, output: [] }, more);

/** A failure, two edits of which the second fixed it, a pass, and a subagent with a deed in the background. */
const board = Storyboard.parse({
  v: 2, title: "Limiter", source: { harness: "codex" }, mode: "public", score: 40, tier: "build", cut: "standard", seed: 7, pack: "core", theme: "night",
  steps: [
    step("s1", "prompt", { text: "Fix the limiter. Use e.g. a queue. Then test it!" }),
    tests("s2", false),
    change("s3", "a.ts"),
    change("s4", "b.ts", { spotlight: true }),
    tests("s5", true),
    step("s6", "spawn", { agents: [{ id: "a1", name: "docs" }] }),
    step("s7", "read", { paths: ["README.md"], total: 1 }, { agent: "a1" }),
    step("s8", "commit", { subject: "fix: limiter" }, { meanwhile: [{ agent: "a1", action: "read", text: "guide.md" }] }),
    step("s9", "end", { ok: true, files: 2, added: 2, removed: 2 }),
  ],
});
const ids = (edits: Edit[]) => applyEdits(board, edits).steps.map(({ id }) => id);

describe("sentences", () => {
  it("add up to the text, and do not end at an abbreviation", () => {
    for (const text of ["Fix it. Then test it!  Done?", "One line", "Use e.g. this. (Really.) Yes", "v1.2 is out… Ship it"]) expect(sentencesOf(text).join("")).toBe(text);
    expect(sentencesOf("Fix it. Use e.g. a queue. Then test it!")).toEqual(["Fix it. ", "Use e.g. a queue. ", "Then test it!"]);
  });
});

describe("edits", () => {
  it("change what they name, and leave the original alone", () => {
    const before = structuredClone(board);
    const next = applyEdits(board, [
      { kind: "set_seconds", step: "s3", seconds: 2.5 },
      { kind: "set_spotlight", step: "s3" },
      { kind: "set_animation", step: "s5", animation: "core/scan" },
      { kind: "cut_sentences", step: "s1", sentences: [2] },
      { kind: "set_look", pack: "arcade", theme: null, with: ["core"], seed: 1 },
    ]);
    expect(board).toEqual(before);
    expect(() => Storyboard.parse(next)).not.toThrow();
    expect(next).toMatchObject({ pack: "arcade", with: ["core"], seed: 1 });
    expect(next.theme).toBeUndefined();
    expect(next.steps[0]).toMatchObject({ data: { text: "Fix the limiter. Then test it!" } });
    expect(next.steps.filter(({ spotlight }) => spotlight).map(({ id }) => id)).toEqual(["s3"]);
    expect(applyEdits(next, [{ kind: "set_animation", step: "s5", animation: null }, { kind: "set_spotlight", step: null }, { kind: "set_look", with: [] }])).not.toMatchObject({ with: expect.anything() });
  });

  it("never add text", () => {
    const known = new Set(onScreenText(board).map(({ text }) => text));
    const next = applyEdits(board, [{ kind: "remove_step", step: "s7" }, { kind: "remove_step", step: "s6" }, { kind: "set_look", pack: "x" }, { kind: "set_animation", step: "s8", animation: "x/y" }]);
    for (const { text } of onScreenText(next)) expect(known).toContain(text);
  });

  it("keep the first and the last step", () => {
    expect(() => ids([{ kind: "remove_step", step: "s1" }])).toThrow("first");
    expect(() => ids([{ kind: "remove_step", step: "s9" }])).toThrow("last");
  });

  it("keep the start of a subagent for as long as it is seen at work, and drop its deeds with it", () => {
    expect(() => ids([{ kind: "remove_step", step: "s6" }])).toThrow("subagent of s7");
    const next = applyEdits(board, [{ kind: "remove_step", step: "s6" }, { kind: "remove_step", step: "s7" }]);
    expect(next.steps.some(({ meanwhile }) => meanwhile)).toBe(false);
  });

  it("keep what fixed a failure, unless the failure goes too or someone insists", () => {
    expect(() => ids([{ kind: "remove_step", step: "s4" }])).toThrow("s4 fixed the failure in s2");
    expect(ids([{ kind: "remove_step", step: "s3" }])).not.toContain("s3");
    expect(ids([{ kind: "remove_step", step: "s4" }, { kind: "remove_step", step: "s2" }])).not.toContain("s4");
    expect(ids([{ kind: "remove_step", step: "s4", keepFailure: true }])).toContain("s2");
  });

  it("cannot make a film too long, but can shorten one that is", () => {
    const longer = board.steps.map(({ id }): Edit => ({ kind: "set_seconds", step: id, seconds: 10 }));
    expect(() => applyEdits(board, longer)).toThrow(`${LONGEST} is the most`);
    const long = { ...board, steps: board.steps.map((item) => ({ ...item, seconds: 10 })) };
    expect(duration(applyEdits(long, [{ kind: "set_seconds", step: "s3", seconds: 9 }]))).toBeLessThan(duration(long));
  });

  it("say what is wrong with them", () => {
    const wrong: [Edit[], string][] = [
      [[{ kind: "remove_step", step: "s99" }], "no step s99"],
      [[{ kind: "set_seconds", step: "s3", seconds: 0 }], "seconds"],
      [[{ kind: "cut_sentences", step: "s3", sentences: [1] }], "only prompts"],
      [[{ kind: "cut_sentences", step: "s1", sentences: [4] }], "no sentence 4"],
      [[{ kind: "cut_sentences", step: "s1", sentences: [1, 2, 3] }], "at least one"],
      [[{ kind: "cut_sentences", step: "s1", sentences: [1] }, { kind: "cut_sentences", step: "s1", sentences: [1] }], "one edit"],
    ];
    for (const [edits, message] of wrong) expect(() => applyEdits(board, edits)).toThrow(message);
    const twins = { ...board, steps: board.steps.map((item) => (item.id === "s3" ? { ...item, id: "s4" } : item)) };
    expect(() => applyEdits(twins, [{ kind: "remove_step", step: "s4" }])).toThrow("2 steps are called s4");
  });
});
