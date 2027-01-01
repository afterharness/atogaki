import { expect, test } from "vitest";
import { dropNoise, findStruggles, measure, score, tierOf } from "../src/index.js";
import { covers, scopeOf } from "../src/scope.js";
import { codemod, edit, narrowPass, prompt, run, sessionOf, stubborn } from "./helpers.js";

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

test.each([
  ["npm test", []],
  ["npx vitest run", []],
  ["npx vitest run test/a.test.ts 2>&1 | tail -5", ["test/a.test.ts"]],
  ["cd web && npx vitest run ./test/a.test.ts:12 --reporter=dot", ["test/a.test.ts"]],
  ["npx vitest run --config vitest.config.ts", []],
  ["pytest tests/test_a.py::test_one", ["tests/test_a.py/test_one"]],
  ["go test ./...", []],
  ["go test ./internal/cli/... ./internal/tui", ["internal/cli", "internal/tui"]],
  ["eslint .", []],
  ["eslint 'src/**/*.ts'", ["src"]],
  ["npx vitest run a.test.ts && npm test", []],
  ["npm test > /tmp/out.txt", []],
  ["cat src/a.ts", []],
])("%s is limited to %j", (command, scope) => expect(scopeOf(run(command, true))).toEqual(scope));

test("a check covers the files and folders inside its own", () => {
  expect(covers([], ["src/a.ts"])).toBe(true);
  expect(covers(["src/a.ts"], [])).toBe(false);
  expect(covers(["src"], ["src/a.ts", "src/b/c.ts"])).toBe(true);
  expect(covers(["src/a.ts"], ["src"])).toBe(false);
  expect(covers(["src/a.ts"], ["src/a.ts", "src/b.ts"])).toBe(false);
  expect(covers(["test/a.test.ts"], ["packages/web/test/a.test.ts"])).toBe(true);
  expect(covers(["packages/web/test/a.test.ts"], ["test/a.test.ts"])).toBe(true);
});

test("a pass of one test file does not end the failure of the suite", () => {
  const { events } = narrowPass();
  expect(findStruggles(events)).toMatchObject([{ failures: [{ id: "e2" }] }]);
  expect(findStruggles(events)[0]?.pass).toBeUndefined();
  const { events: whole } = sessionOf([...events, run("npx vitest run", true)]);
  expect(findStruggles(dropNoise(whole))).toMatchObject([{ pass: { id: "e5" }, fix: { id: "e3" } }]);
});

test("failures of several files are over when each of them passed", () => {
  const { events } = sessionOf([
    run("vitest run test/a.test.ts", false),
    run("vitest run test/b.test.ts", false),
    edit("src/a.ts"),
    run("vitest run test/a.test.ts", true),
    edit("src/b.ts"),
    run("vitest run test/b.test.ts", true),
  ]);
  expect(findStruggles(events)).toMatchObject([{ pass: { id: "e5" }, fix: { id: "e4" } }]);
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
