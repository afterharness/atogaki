import { describe, expect, test } from "vitest";
import { diffHunks } from "../src/util.js";

describe("comparing two versions of a file", () => {
  const text = (...lines: string[]) => lines.join("\n") + "\n";
  const show = (before: string, after: string) => diffHunks(before, after).map((hunk) => hunk.map(({ op, text: line }) => op + line).join("|"));

  test("gives changes that are far apart a hunk of their own", () => {
    const lines = Array.from({ length: 20 }, (_, index) => `l${index}`);
    const after = lines.map((line) => (line === "l2" ? "x" : line)).filter((line) => line !== "l15");
    expect(show(text(...lines), text(...after))).toEqual([" l0| l1|-l2|+x| l3| l4| l5", " l12| l13| l14|-l15| l16| l17| l18"]);
  });

  test("handles new, emptied, and unchanged files", () => {
    expect(show("", text("a", "b"))).toEqual(["+a|+b"]);
    expect(show(text("a"), "")).toEqual(["-a"]);
    expect(show(text("a"), text("a"))).toEqual([]);
  });
});
