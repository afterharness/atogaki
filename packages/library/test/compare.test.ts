import { describe, expect, it } from "vitest";
import { compareBoards, summarize } from "@atogaki/library";
import type { Step, Storyboard } from "@atogaki/schema";

const run = (id: string, command: string, from?: string[]): Step => ({
  id, agent: "main", seconds: 1, action: "run", data: { command, class: "test", ok: true, exit: 0, output: [] }, ...(from ? { from } : {}),
});
const prompt: Step = { id: "s1", agent: "main", seconds: 2, action: "prompt", data: { text: "Do it" } };
const end: Step = { id: "s9", agent: "main", seconds: 1, action: "end", data: { ok: true, files: 1, added: 1, removed: 0 } };
const board = (steps: Step[], changes: Partial<Storyboard> = {}): Storyboard => ({
  v: 2, title: "A film", source: { harness: "codex" }, mode: "public", score: 10, tier: "spark", cut: "standard", seed: 1, pack: "core", steps: [prompt, ...steps, end], ...changes,
});

describe("comparing storyboards", () => {
  it("finds nothing between equal ones", () => {
    const changes = compareBoards(board([run("s2", "a")]), board([run("s2", "a")]));
    expect(changes).toEqual({ steps: [], film: [] });
    expect(summarize(changes)).toBe("");
  });

  it("tells what was done by hand", () => {
    const before = board([run("s2", "a", ["1"]), run("s3", "b", ["2"]), run("s4", "c", ["3"])]);
    const after = board([{ ...run("s3", "b", ["2"]), seconds: 2, spotlight: true }, run("s4", "c, but shorter", ["3"])], { theme: "/my/themes/dusk", seed: 2 });
    const changes = compareBoards(before, after);
    expect(changes.steps).toEqual([
      { kind: "removed", place: 2, action: "run", text: "✓ a" },
      { kind: "changed", place: 2, action: "run", text: "✓ b", seconds: [1, 2], spotlight: true },
      { kind: "changed", place: 3, action: "run", text: "✓ c, but shorter", reworded: true },
    ]);
    expect(changes.film).toEqual([{ part: "theme", from: null, to: "dusk" }, { part: "seed", from: "1", to: "2" }]);
    expect(summarize(changes)).toBe("1 step removed, 1 retimed, 1 with other text, other spotlight, other theme, seed");
  });

  it("tells of another cold open, but not of another moment of it", () => {
    const open = (step: string, animation?: string) => board([run("s2", "a")], { open: { seconds: 1.3, step, ...(animation ? { animation } : {}) } });
    expect(compareBoards(board([run("s2", "a")]), open("s2")).film).toEqual([{ part: "open", from: null, to: "any" }]);
    expect(compareBoards(open("s2"), open("s9", "core/skyline")).film).toEqual([{ part: "open", from: "any", to: "core/skyline" }]);
    expect(compareBoards(open("s2"), open("s9")).film).toEqual([]);
  });

  it("goes by the events and not the ids when a session was planned again", () => {
    const before = board([run("s2", "a", ["1"]), run("s3", "b", ["2"]), run("s4", "c", ["3"])]);
    const after = board([run("s2", "b", ["2"]), run("s3", "new", ["9"]), run("s4", "c", ["3"])]);
    expect(compareBoards(before, after).steps.map(({ kind, text }) => [kind, text])).toEqual([["removed", "✓ a"], ["added", "✓ new"]]);
  });

  it("notices only the step that moved", () => {
    const [a, b, c, d] = [run("s2", "a"), run("s3", "b"), run("s4", "c"), run("s5", "d")];
    expect(compareBoards(board([a, b, c, d]), board([d, a, b, c])).steps).toEqual([{ kind: "changed", place: 2, action: "run", text: "✓ d", moved: true }]);
  });
});
