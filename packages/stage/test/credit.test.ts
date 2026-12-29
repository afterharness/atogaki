import { expect, test } from "vitest";
import { creditText } from "@atogaki/stage";

const models = ["claude-opus-5-6", "claude-haiku-4-5"];

test("names the harness and its models", () => {
  expect(creditText({ harness: "claude-code", models }, 60)).toEqual({ harness: "Claude Code", models: "claude-opus-5-6 + claude-haiku-4-5" });
  expect(creditText({ harness: "pi" }, 60)).toEqual({ harness: "Pi", models: "" });
});

test("counts the models that do not fit, and never gets wider than its room", () => {
  expect(creditText({ harness: "claude-code", models }, 35).models).toBe("claude-opus-5-6 + 1");
  for (let max = 4; max < 60; max++) {
    const { harness, models: text } = creditText({ harness: "claude-code", models }, max);
    expect(harness.length + (text ? 2 + text.length : 0)).toBeLessThanOrEqual(max);
  }
});
