import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { formatSession, jsonSchemas, parseSession, SessionEvent, type Session } from "@ekonte/schema";

const session: Session = {
  header: {
    v: 1,
    harness: "test",
    fidelity: { time: true, output: true, hunks: true, agents: false },
  },
  events: [{ id: "1", agent: "main", t: 0, kind: "prompt", text: "Hi\nthere" }],
};

test("sessions survive a round trip", () => {
  expect(parseSession(formatSession(session))).toEqual(session);
});

test("a bad line is named", () => {
  expect(() => parseSession(formatSession(session) + '{"kind":"nope"}')).toThrow(/line 3/);
});

test("thinking text cannot be represented", () => {
  const result = SessionEvent.safeParse({ id: "1", agent: "main", t: 0, kind: "think", text: "x" });
  expect(result.success).toBe(false);
});

/** Run with UPDATE_SCHEMAS=1 to rewrite the published files after a change. */
test("published JSON Schemas match the types", () => {
  for (const [name, schema] of Object.entries(jsonSchemas())) {
    const file = new URL(`../json/${name}`, import.meta.url);
    const text = JSON.stringify(schema, null, 2) + "\n";
    if (process.env.UPDATE_SCHEMAS) writeFileSync(file, text);
    expect(readFileSync(file, "utf8")).toBe(text);
  }
});
