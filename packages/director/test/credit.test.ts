import { expect, test } from "vitest";
import { onScreenText } from "@atogaki/schema";
import { creditModels, direct, modelName, toAbstract } from "../src/index.js";
import { stubborn } from "./helpers.js";

test.each([
  ["claude-opus-5-6", "claude-opus-5-6"],
  ["claude-haiku-4-5-20251001", "claude-haiku-4-5"],
  ["us.anthropic.claude-sonnet-4-5-20250929-v1:0", "claude-sonnet-4-5"],
  ["anthropic/claude-opus-5-6", "claude-opus-5-6"],
  ["gpt-4o-2024-08-06", "gpt-4o"],
  ["gpt-5.2-codex", "gpt-5.2-codex"],
])("%s is credited as %s", (id, name) => {
  expect(modelName(id)).toBe(name);
  expect(id).toContain(name);
});

test("the main agent's model comes first, even when subagents did more", () => {
  const { events } = stubborn(6);
  const work = events.map((event, index) => (index < 3 ? { ...event, model: "large" } : { ...event, agent: "a1", model: "small" }));
  expect(creditModels(work)).toEqual(["large", "small"]);
  expect(creditModels(events, "vendor/large")).toEqual(["large"]);
  expect(creditModels(events)).toEqual([]);
});

test("the credit is part of the text to review, and abstract mode hides the models", () => {
  const session = stubborn(6);
  session.header = { ...session.header, harness: "codex", model: "our-secret-model" };
  const board = direct(session);
  expect(onScreenText(board).filter((item) => item.step === "credit").map((item) => item.text)).toEqual(["Codex", "our-secret-model"]);
  expect(toAbstract(board).source).toEqual({ harness: "codex" });
  expect(toAbstract({ ...board, source: { harness: "Project Falcon" } }).source).toEqual({ harness: "agent" });
});
