import { expect, test } from "vitest";
import { dropNoise, findStruggles, measure, score, tierOf } from "../src/index.js";
import { codemod, edit, prompt, run, sessionOf, stubborn } from "./helpers.js";

const NOTHING = {
  failuresFixed: 0,
  filesChanged: 0,
  linesChanged: 0,
  toolCalls: 0,
  activeMinutes: 0,
  subagents: 0,
};

test("struggle outscores bulk", () => {
  const fix = score(measure(stubborn(6)));
  const bulk = score(measure(codemod(200)));
  expect(fix).toBeGreaterThan(bulk);
  expect(tierOf(fix)).toBe("saga");
});

test("a trivial fix is a spark", () => {
  const session = sessionOf([prompt("Fix the typo"), edit("README.md"), run("npm test", true)]);
  expect(tierOf(score(measure(session)))).toBe("spark");
});

test("a large refactor with subagents and failures is epic", () => {
  const signals = { failuresFixed: 5, filesChanged: 40, linesChanged: 3000, toolCalls: 260, activeMinutes: 75, subagents: 4 };
  expect(score(signals)).toBe(96);
});

test("the scale runs from 0 to 100 and caps", () => {
  expect(score(NOTHING)).toBe(0);
  const full = { failuresFixed: 6, filesChanged: 40, linesChanged: 2000, toolCalls: 200, activeMinutes: 60, subagents: 6 };
  expect(score(full)).toBe(100);
  expect(score({ ...full, filesChanged: 9999 })).toBe(100);
});

test("missing signals are left out, not counted as zero", () => {
  const full = { failuresFixed: 6, filesChanged: 40, linesChanged: 2000, toolCalls: 200, activeMinutes: null, subagents: null };
  expect(score(full)).toBe(100);
  expect(measure(sessionOf([edit("a.ts")], { time: false, agents: false }))).toMatchObject({
    activeMinutes: null,
    subagents: null,
  });
});

test.each([[0, "spark"], [24, "spark"], [25, "build"], [49, "build"], [50, "saga"], [74, "saga"], [75, "epic"], [100, "epic"]])(
  "score %i is %s",
  (value, tier) => expect(tierOf(value)).toBe(tier),
);

test("time away does not count as work", () => {
  const { events, header } = sessionOf([prompt("a"), edit("a.ts")]);
  const session = { header, events: events.map((event, i) => ({ ...event, t: i * 8 * 3600_000 })) };
  expect(measure(session).activeMinutes).toBe(5);
});

test("a struggle links its failures, fix, and pass", () => {
  const { events } = stubborn(3);
  const [struggle, ...rest] = findStruggles(events);
  expect(rest).toEqual([]);
  expect(struggle?.failures).toHaveLength(3);
  expect(struggle?.fix?.id).toBe(events.at(-2)?.id);
  expect(struggle?.pass?.id).toBe(events.at(-1)?.id);
});

test("a failure that never passed stays open", () => {
  const { events } = sessionOf([edit("a.ts"), run("npm test", false), run("npm run build", true)]);
  expect(findStruggles(events)[0]?.pass).toBeUndefined();
});

test("noise is dropped, but a pass after a failure is not", () => {
  const { events } = sessionOf([
    edit("package-lock.json", 900),
    edit("dist/a.js"),
    { ...edit("/private/tmp/x/try.mjs") },
    run("prettier --write .", true),
    run("npm test", true),
    run("npm test", true),
    run("npm test", false),
    run("npm test", true),
  ]);
  expect(dropNoise(events).map((event) => event.id)).toEqual(["e4", "e6", "e7"]);
});
