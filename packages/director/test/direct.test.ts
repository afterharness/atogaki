import { describe, expect, test } from "vitest";
import { duration, onScreenText, Storyboard, type Beat, type Cut } from "@ekonte/schema";
import { BLOCK, direct, sliceCommit, TEMPO, TIERS, toAbstract } from "../src/index.js";
import { captionFor, fileLabels } from "../src/captions.js";
import { excerpt, keywords, outputLines, shortenPrompt } from "../src/text.js";
import { codemod, edit, prompt, read, run, search, sessionOf, stubborn } from "./helpers.js";

const actions = (beats: Beat[]) => beats.map((beat) => beat.action);

test("a struggle becomes failure, fix, and pass, in that order", () => {
  const board = direct(stubborn(6));
  const middle = board.beats.slice(2, -1);
  const failure = middle.findIndex((beat) => beat.action === "shell" && !beat.data.ok);
  const fix = middle.findIndex((beat) => beat.action === "edit" && beat.data.fix);
  const pass = middle.findIndex((beat) => beat.action === "shell" && beat.data.ok);
  expect([failure, fix, pass].every((at) => at >= 0)).toBe(true);
  expect(failure).toBeLessThan(fix);
  expect(fix).toBeLessThan(pass);
  expect(middle[failure]).toMatchObject({ data: { tries: 6 }, caption: { text: "Tests fail. 6 times." } });
  expect(middle[fix]?.spotlight).toBe(true);
  expect(board.beats[0]).toMatchObject({ data: { stamp: "FAILED", line: "6 failed tries. 1 green test run." } });
});

test("every reel opens, asks, and pays off", () => {
  for (const session of [stubborn(1), codemod(50), sessionOf([prompt("Read this for me please"), read("a.ts")])]) {
    const { beats } = direct(session);
    expect(actions(beats).slice(0, 2)).toEqual(["open", "prompt"]);
    expect(beats.at(-1)?.action).toBe("payoff");
    expect(beats.filter((beat) => beat.spotlight)).toHaveLength(1);
  }
});

test.each(["teaser", "standard", "deep"] as Cut[])("%s cuts stay inside the limits", (cut) => {
  for (const session of [stubborn(1), stubborn(6), codemod(3), codemod(200)]) {
    const board = direct(session, { cut });
    expect(() => Storyboard.parse(board)).not.toThrow();
    expect(duration(board)).toBeLessThanOrEqual(60);
    expect(board.beats.length).toBeLessThanOrEqual(TIERS[board.tier].beats[1]);
    for (const beat of board.beats) {
      expect(beat.seconds % TEMPO).toBe(0);
      expect(beat.seconds).toBeGreaterThanOrEqual(1.5);
    }
  }
});

test("a teaser is shorter than a deep cut", () => {
  const session = stubborn(6);
  expect(duration(direct(session, { cut: "teaser" }))).toBeLessThan(duration(direct(session, { cut: "deep" })));
});

test("the same session always gives the same storyboard", () => {
  expect(direct(stubborn(4))).toEqual(direct(stubborn(4)));
});

test("noise never reaches the storyboard", () => {
  const session = sessionOf([prompt("Add the zod dependency"), edit("package-lock.json", 900), edit("src/a.ts"), run("npx prettier --write .", true)]);
  expect(JSON.stringify(direct(session))).not.toMatch(/package-lock|prettier/);
});

test("reads and searches merge into one explore beat", () => {
  const session = sessionOf([prompt("Explain how routing works here"), read("a.ts"), search("route", 4), read("b.ts"), read("a.ts")]);
  const explore = direct(session).beats.filter((beat) => beat.action === "read");
  expect(explore).toHaveLength(1);
  expect(explore[0]?.data).toEqual({ paths: ["a.ts", "b.ts"], total: 2 });
});

test("a session with nothing to show is refused", () => {
  expect(() => direct(sessionOf([prompt("hi")]))).toThrow(/nothing to show/);
});

test("a commit slice holds only that commit's work", () => {
  const session = sessionOf([
    prompt("Build both features for me"),
    edit("a.ts"),
    run('git add -A && git commit -qm "feat: add a"', true),
    edit("b.ts"),
    run("npm test", true),
    run("git commit -m 'feat(api): add b'", true),
    edit("c.ts"),
  ]);
  const board = direct(sliceCommit(session, "feat(api): add b"), { ask: "Add b" });
  const text = JSON.stringify(board);
  expect(text).toContain("b.ts");
  expect(text).not.toMatch(/[ac]\.ts/);
  expect(board.title).toBe("Add b");
  expect(() => sliceCommit(session, "feat: nope")).toThrow(/no commit/);
});

test("abstract mode keeps the shape and none of the words", () => {
  const board = direct(stubborn(6), { title: "Secret project" });
  board.beats[1]!.caption.text = "Typed in by a model: Zephyr";
  const hidden = toAbstract(board);
  expect(() => Storyboard.parse(hidden)).not.toThrow();
  expect(actions(hidden.beats)).toEqual(actions(board.beats));
  expect(duration(hidden)).toBe(duration(board));
  const allowed = new RegExp(
    `^([${BLOCK} ]+(\\.[a-z]{1,5})?|test|FAILED|6 failed tries\\. 1 green test run\\.|The ask|A coding session|Tests fail\\. 6 times\\.|Then: 1 line|All green|Done|First, read the code|Back to the code|\\d+ lines? reworked|files changed|lines (added|removed)|failures fixed|minutes|agents)$`,
  );
  for (const { text } of onScreenText(hidden)) expect(text).toMatch(allowed);
  expect(toAbstract(hidden)).toEqual(hidden);
});

test("prompts are cut to their opening sentences", () => {
  expect(shortenPrompt("Fix the login bug. Thanks!\n\n# Long spec\nlots of text")).toBe("Fix the login bug. Thanks!");
  expect(shortenPrompt("```js\ncode\n```\nPlease make this v1.2 compatible")).toBe("Please make this v1.2 compatible");
  expect(shortenPrompt("word ".repeat(80)).length).toBeLessThanOrEqual(130);
});

test("keywords prefer what the session worked on", () => {
  expect(keywords("Please add rate limiting to the public API routes", "src/limiting.ts")).toContain("limiting");
});

test("long code lines are cropped around the change", () => {
  const same = "const response = await client.request(options, ";
  const lines = excerpt([[{ op: "-", text: `${same}false);` }, { op: "+", text: `${same}true);` }]]);
  expect(lines[0]?.text).toContain("false");
  expect(lines[1]?.text).toContain("true");
  for (const line of lines) expect(line.text.length).toBeLessThanOrEqual(34);
});

describe("command output", () => {
  const mixed = ["board 0 3", '61000 main edit {"ok":true}', "Tests  25 passed (25)", "AssertionError: expected 1 to be 2", "202M node_modules"];

  test("shows only lines that are evidence of the result", () => {
    expect(outputLines(mixed, true, 4)).toEqual(["Tests  25 passed (25)"]);
    expect(outputLines(mixed, false, 4)).toEqual(["AssertionError: expected 1 to be 2"]);
  });

  test("shows nothing for a pass without evidence, but keeps an unfamiliar failure", () => {
    expect(outputLines(["board 0 3"], true, 4)).toEqual([]);
    expect(outputLines(["board 0 3"], false, 4)).toEqual(["board 0 3"]);
  });
});

describe("commit slices by time", () => {
  const session = sessionOf([
    { ...edit("src/a.ts", 5), t: 1_000 },
    { ...run("node release.mjs", true), t: 5_000 },
    { ...edit("src/b.ts", 5), t: 5_000 },
    { ...edit("src/c.ts", 5), t: 9_000 },
    { ...run("node release.mjs", true), t: 12_000 },
  ]);
  const started = Date.parse("2026-01-05T10:00:00Z");
  session.header.started = new Date(started).toISOString();
  const paths = (at: number, earlier: number[]) =>
    sliceCommit(session, "feat: x", { at: started + at, earlier: earlier.map((time) => started + time) }).events.flatMap((event) => (event.kind === "edit" ? [event.path] : []));

  test("finds commits made inside scripts, and gives later writes to the next one", () => {
    expect(paths(5_000, [-90_000])).toEqual(["src/a.ts"]);
    expect(paths(13_000, [5_000, -90_000])).toEqual(["src/b.ts", "src/c.ts"]);
  });

  test("two commits by one command share their edits", () => {
    expect(paths(13_000, [13_000, 12_000, 5_000])).toEqual(["src/b.ts", "src/c.ts"]);
  });

  test("a commit from another day is not in this session", () => {
    expect(() => paths(-86_400_000, [])).toThrow("no commit");
    expect(() => paths(86_400_000, [])).toThrow("no commit");
  });
});

test("files that share a name are told apart by folder", () => {
  const labels = fileLabels(["packages/one/src/scenes.ts", "packages/two/src/scenes.ts", "src/app.ts"]);
  expect([...labels.values()]).toEqual(["one/scenes.ts", "two/scenes.ts"]);
  const data = { path: "packages/two/src/scenes.ts", added: 9, removed: 0, lines: [], others: [], fix: false };
  expect(captionFor({ action: "edit", data }, { named: true, nth: 1, labels }).text).toBe("Building two/scenes.ts");
});

test("a test file is not credited with the fix while real code changed too", () => {
  const session = sessionOf([
    prompt("Fix the login redirect loop"),
    run("npm test", false, ["1 failed"]),
    edit("src/login.ts"),
    edit("test/login.test.ts"),
    run("npm test", true, ["2 passed"]),
  ]);
  const fix = direct(session).beats.find((beat) => beat.action === "edit" && beat.data.fix);
  expect(fix?.data).toMatchObject({ path: "src/login.ts" });
});

test("new code is shown without its comments", () => {
  const add = (text: string) => ({ op: "+" as const, text });
  const lines = excerpt([["/** Adds. */", "function add(a, b) {", "", "  // Sum.", "  return a + b;", "}"].map(add)]);
  expect(lines.map((line) => line.text)).toEqual(["function add(a, b) {", "  return a + b;", "}"]);
});
