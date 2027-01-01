import { describe, expect, test } from "vitest";
import { duration, onScreenText, schedule, Storyboard, type Cut, type Step } from "@atogaki/schema";
import { BLOCK, direct, LONGEST, sliceCommit, toAbstract } from "../src/index.js";
import { explain } from "../src/direct.js";
import { gather } from "../src/moments.js";
import { CODE_WIDTH, excerpt, outputLines, shortenPrompt } from "../src/text.js";
import { codemod, edit, narrowPass, prompt, read, run, search, sessionOf, stubborn } from "./helpers.js";

const actions = (steps: Step[]) => steps.map((step) => step.action);

test("a struggle plays as failure, fix, and pass, in that order", () => {
  const { steps } = direct(stubborn(6));
  const fix = steps.findIndex((step) => step.spotlight);
  expect(steps[fix]).toMatchObject({ action: "edit", data: { path: "src/login.ts" } });
  expect(steps.slice(0, fix).some((step) => step.action === "run" && !step.data.ok)).toBe(true);
  expect(steps.slice(fix).some((step) => step.action === "run" && step.data.ok)).toBe(true);
});

test("a film opens with the prompt as written and ends with the result", () => {
  for (const session of [stubborn(1), codemod(50), sessionOf([prompt("Read this for me please"), read("a.ts")])]) {
    const { steps } = direct(session);
    expect(steps[0]).toMatchObject({ action: "prompt", data: { text: (session.events[0] as { text: string }).text } });
    expect(steps.at(-1)?.action).toBe("end");
  }
});

test("every string on screen comes from the session", () => {
  const session = stubborn(6);
  const source = JSON.stringify(session);
  for (const { text } of onScreenText(direct(session))) expect(source).toContain(text.replace(/…/g, "").trim());
});

test("steps are quick, and keep the order of the session", () => {
  const { steps } = direct(stubborn(6));
  const work = steps.slice(1, -1);
  expect(work.reduce((sum, step) => sum + step.seconds, 0) / work.length).toBeLessThan(1.3);
  const order = work.map((step) => Number(step.from?.[0]?.slice(1)));
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

test("an edit lasts longer the more code it streams, unless the code is hidden", () => {
  const seconds = (count: number, abstract = false) => {
    const lines = Array.from({ length: count }, (_, index) => ({ op: "+" as const, text: `const value${index} = compute(input, ${index});` }));
    const session = sessionOf([{ kind: "edit", path: "src/a.ts", op: "create", added: count, removed: 0, hunks: [lines] }]);
    return direct(session, { abstract }).steps.find((step) => step.action === "edit")?.seconds ?? 0;
  };
  expect(seconds(8)).toBeGreaterThan(seconds(2) + 0.8);
  expect(seconds(8)).toBeLessThanOrEqual(2.8);
  // Without code to read, it goes by the size of the change, up to a limit.
  expect(seconds(40, true)).toBeGreaterThan(seconds(2, true) + 0.5);
  expect(seconds(5000, true)).toBe(2.5);
});

test.each(["teaser", "standard", "deep"] as Cut[])("%s cuts stay inside the limits", (cut) => {
  for (const session of [stubborn(1), stubborn(6), codemod(3), codemod(200)]) {
    const board = direct(session, { cut });
    expect(() => Storyboard.parse(board)).not.toThrow();
    expect(duration(board)).toBeLessThanOrEqual(LONGEST);
  }
});

test("the same check never runs twice without an edit on screen in between", () => {
  const noisy = sessionOf([
    prompt("Make the limiter pass its tests"),
    ...Array.from({ length: 30 }, (_, index) => edit(`src/part${index}.ts`, 40)),
    run("npm test", false, ["1 failed"]),
    run("npm test", false, ["1 failed"]),
    read("src/limiter.ts"),
    edit("src/limiter.ts"),
    run("npm test", true, ["9 passed"]),
    ...Array.from({ length: 30 }, (_, index) => edit(`src/more${index}.ts`, 40)),
  ]);
  for (const session of [noisy, stubborn(1), stubborn(6)]) {
    for (const cut of ["teaser", "standard", "deep"] as Cut[]) {
      let ran = false;
      for (const step of direct(session, { cut }).steps) {
        if (step.action === "edit") ran = false;
        if (step.action !== "run") continue;
        expect(ran).toBe(false);
        ran = true;
      }
    }
  }
  const { steps } = direct(noisy);
  const passed = steps.findIndex((step) => step.action === "run" && step.data.ok);
  expect(steps.slice(0, passed).findLast((step) => step.action === "edit")?.data).toMatchObject({ path: "src/limiter.ts" });
});

test("a failure is not shown when nothing recorded what fixed it", () => {
  const { steps } = direct(sessionOf([prompt("Get the tests to pass again"), edit("a.ts"), run("npm test", false, ["1 failed"]), run("npm test", true, ["2 passed"])]));
  expect(steps.filter((step) => step.action === "run").map((step) => step.data)).toMatchObject([{ ok: true }]);
});

test("a failure does not stay open when the session got past it", () => {
  const { moments } = gather(sessionOf([edit("a.ts"), run("npm test", false, ["1 failed"]), edit("b.ts"), run("npm test", true, ["2 passed"])]));
  expect(explain(moments, moments.slice(0, 3), 20).map((moment) => moment.action)).toEqual(["edit", "edit"]);
  expect(explain(moments.slice(0, 3), moments.slice(0, 3), 20).map((moment) => moment.action)).toEqual(["edit", "run", "edit"]);
});

test("a film does not end well when only a part of what failed passed", () => {
  const { steps } = direct(narrowPass());
  expect(steps.flatMap((step) => (step.action === "run" ? [[step.data.command, step.data.ok]] : []))).toEqual([
    ["vitest run", false],
    ["vitest run test/login.test.ts", true],
  ]);
  expect(steps.at(-1)?.data).toMatchObject({ ok: false });
});

test("a film that ends well has no failure left in it", () => {
  const { moments } = gather(sessionOf([edit("a.ts"), run("npm test", false, ["1 failed"]), edit("b.ts"), run("npm test", false, ["1 failed"])]));
  expect(explain(moments, moments, 20).map((moment) => moment.action)).toEqual(["edit", "run", "edit", "run"]);
  expect(explain(moments, moments, 20, true).map((moment) => moment.action)).toEqual(["edit", "edit"]);
});

test("a teaser is shorter than a deep cut", () => {
  expect(duration(direct(codemod(60), { cut: "teaser" }))).toBeLessThan(duration(direct(codemod(60), { cut: "deep" })));
});

test("the same session always gives the same storyboard", () => {
  expect(direct(stubborn(4))).toEqual(direct(stubborn(4)));
});

test("noise never reaches the storyboard", () => {
  const session = sessionOf([prompt("Add the zod dependency"), edit("package-lock.json", 900), edit("src/a.ts"), run("npx prettier --write .", true)]);
  expect(JSON.stringify(direct(session))).not.toMatch(/package-lock|prettier/);
});

test("files read in a row become one step", () => {
  const session = sessionOf([prompt("Explain how routing works here"), read("a.ts"), read("b.ts"), read("a.ts"), search("route", 4), read("c.ts")]);
  expect(direct(session).steps.slice(1, -1).map((step) => step.data)).toMatchObject([{ paths: ["a.ts", "b.ts"] }, { query: "route" }, { paths: ["c.ts"] }]);
});

test("edits without a step of their own still change the scene, once each", () => {
  const { steps } = direct(codemod(40), { cut: "teaser" });
  const changed = steps.flatMap((step) => [...(step.action === "edit" ? [step.data.path] : []), ...(step.also ?? []).map((file) => file.path)]);
  expect(new Set(changed).size).toBe(40);
  expect(changed).toHaveLength(40);
  expect(steps.find((step) => step.action === "end")?.data).toMatchObject({ files: 40 });
});

test("subagents work side by side, and only after they were started", () => {
  const by = (agent: string, event: object) => ({ ...event, agent }) as never;
  const session = sessionOf([
    prompt("Review everything in parallel"),
    { kind: "agent", op: "spawned", role: "reviewer", child: "x" },
    { kind: "agent", op: "spawned", role: "tester", child: "y" },
    by("x", read("a.ts")),
    by("y", run("npm test", true)),
    by("x", edit("a.ts")),
    by("ghost", edit("ghost.ts")),
  ]);
  const board = direct(session);
  const spawn = board.steps.findIndex((step) => step.action === "spawn");
  const slots = schedule(board);
  const first = (agent: string) => slots[board.steps.findIndex((step) => step.agent === agent)]?.start;
  expect(board.steps[spawn]?.data).toMatchObject({ agents: [{ id: "x" }, { id: "y" }] });
  expect(first("x")).toBe(slots[spawn]?.end);
  expect(first("y")).toBe(slots[spawn]?.end);
  expect(JSON.stringify(board)).not.toContain("ghost");
});

test("a session with nothing to show is refused", () => {
  expect(() => direct(sessionOf([prompt("hi")]))).toThrow(/nothing to show/);
});

test("a commit slice holds only that commit's work, under its own subject", () => {
  const session = sessionOf([
    prompt("Build both features for me"),
    edit("a.ts"),
    run('git add -A && git commit -qm "feat: add a"', true),
    edit("b.ts"),
    run("npm test", true),
    run("git commit -m 'feat(api): add b'", true),
    edit("c.ts"),
  ]);
  const subject = "feat(api): add b";
  const board = direct(sliceCommit(session, subject), { commit: { sha: "abc1234", subject } });
  const text = JSON.stringify(board);
  expect(text).toContain("b.ts");
  expect(JSON.stringify(board.steps)).not.toMatch(/[ac]\.ts/);
  expect(text).not.toContain("c.ts");
  // What was already there is part of the scene, but no step is about it.
  expect(board.repo).toEqual([{ path: "a.ts", lines: 1 }]);
  expect(JSON.stringify(toAbstract(board))).not.toContain("a.ts");
  expect(board.title).toBe("Add b");
  expect(board.steps[0]).toMatchObject({ action: "prompt", data: { text: subject, commit: "abc1234" } });
  expect(() => sliceCommit(session, "feat: nope")).toThrow(/no commit/);
});

describe("abstract mode", () => {
  const board = direct(stubborn(6));

  test("keeps the shape and none of the words", () => {
    const hidden = toAbstract(board);
    expect(() => Storyboard.parse(hidden)).not.toThrow();
    expect(actions(hidden.steps)).toEqual(actions(board.steps));
    // Edits need no time to be read any more.
    expect(duration(hidden)).toBeLessThanOrEqual(duration(board));
    for (const step of hidden.steps) if (step.action === "edit") expect(step.seconds).toBeLessThanOrEqual(2.8);
    for (const step of hidden.steps) if (step.action === "run") expect(step.data.output).toEqual([]);
    for (const { step, text } of onScreenText(hidden)) if (step !== "credit") expect(text).toMatch(new RegExp(`^([${BLOCK} /]+(\\.[a-z]{1,5})?|test|main)$`));
    expect(toAbstract(hidden)).toEqual(hidden);
  });

  test("steps keep numbered ids and the animations they name, but no other ids", () => {
    const [first, second, third, ...rest] = board.steps as [Step, Step, Step, ...Step[]];
    const steps = [{ ...second, animation: "core/scan" }, { ...third, id: "secret plan", animation: "my secret" }, first, { ...first }, ...rest] as Step[];
    const hidden = toAbstract({ ...board, steps });
    expect(hidden.steps.map(({ id }) => id).slice(0, 3)).toEqual(["s2", expect.stringMatching(/^s\d+$/), "s1"]);
    expect(new Set(hidden.steps.map(({ id }) => id)).size).toBe(steps.length);
    expect(hidden.steps.map(({ animation }) => animation).slice(0, 2)).toEqual(["core/scan", undefined]);
    expect(JSON.stringify(hidden)).not.toContain("secret");
    expect(toAbstract(hidden)).toEqual(hidden);
  });

  test("a file keeps one name, and no two files share one", () => {
    const names = (source: Storyboard) => source.steps.flatMap((step) => (step.action === "read" ? step.data.paths : step.action === "edit" ? [step.data.path] : (step.also ?? []).map((file) => file.path)));
    for (const source of [board, direct(codemod(60))]) {
      expect(new Set(names(toAbstract(source))).size).toBe(new Set(names(source)).size);
    }
  });
});

test("prompts are cut to their opening sentences", () => {
  expect(shortenPrompt("Fix the login bug. Thanks!\n\n# Long spec\nlots of text")).toBe("Fix the login bug. Thanks!");
  expect(shortenPrompt("```js\ncode\n```\nPlease make this v1.2 compatible")).toBe("Please make this v1.2 compatible");
  expect(shortenPrompt("word ".repeat(80)).length).toBeLessThanOrEqual(220);
});

test("only extremely long code lines are cropped, around the change", () => {
  const same = `const response = await client.request(${"options, ".repeat(60)}`;
  const lines = excerpt([[{ op: "-", text: `${same}false);` }, { op: "+", text: `${same}true);` }]]);
  expect(lines[0]?.text).toContain("false");
  expect(lines[1]?.text).toContain("true");
  for (const line of lines) expect(line.text.length).toBeLessThanOrEqual(CODE_WIDTH);
  const normal = `call(${"value, ".repeat(35)});`;
  expect(excerpt([[{ op: "+", text: normal }]])[0]?.text).toBe(normal);
});

describe("the code of an edit", () => {
  const add = (text: string) => ({ op: "+" as const, text });
  const block = (name: string, length: number) => [`function ${name}() {`, ...Array.from({ length }, (_, index) => `  step(${index});`), "}"].map(add);

  test("is as many whole functions as fit", () => {
    const lines = excerpt([[add('import a from "a";'), ...block("one", 10), ...block("two", 10), ...block("three", 20)]]);
    expect(lines).toEqual([...block("one", 10), ...block("two", 10)]);
  });

  test("skips a function that is too long for one that fits", () => {
    expect(excerpt([[...block("long", 60), ...block("short", 6)]])).toEqual(block("short", 6));
  });

  test("ends between two parts when it is all one piece", () => {
    const inner = Array.from({ length: 12 }, (_, index) => [`  it(${index}, () => {`, "    check();", "    check();", "  });"].map(add)).flat();
    const lines = excerpt([[add("describe(() => {"), ...inner, add("});")]]);
    expect(lines.length).toBeLessThanOrEqual(36);
    expect(lines.at(-1)?.text).toBe("  });");
  });

  test("is the whole patch, with its context and its other hunks", () => {
    const hunk = (name: string) => [{ op: " " as const, text: "{" }, { op: "-" as const, text: `  old(${name});` }, { op: "+" as const, text: `  new(${name});` }, { op: " " as const, text: "}" }];
    expect(excerpt([hunk("a"), hunk("b")])).toEqual([...hunk("a"), { op: " ", text: "" }, ...hunk("b")]);
  });
});

describe("command output", () => {
  const mixed = ["board 0 3", '61000 main edit {"ok":true}', "Tests  25 passed (25)", "AssertionError: expected 1 to be 2", "202M node_modules"];

  test("shows only lines that are evidence of the result", () => {
    expect(outputLines(mixed, true, 4)).toEqual(["Tests  25 passed (25)"]);
    expect(outputLines([...mixed, "warning: 3 passed"], true, 4)).toEqual(["Tests  25 passed (25)"]);
    expect(outputLines(mixed, false, 4)).toEqual(["AssertionError: expected 1 to be 2"]);
  });

  test("shows only summaries when several commands ran at once", () => {
    expect(outputLines(["error overlap at 3 s", "Tests  1 failed | 3 passed"], false, 4, true)).toEqual(["Tests  1 failed | 3 passed"]);
    expect(outputLines(["error overlap at 3 s"], false, 4, true)).toEqual([]);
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

test("a test file is not credited with the fix while real code changed too", () => {
  const session = sessionOf([
    prompt("Fix the login redirect loop"),
    run("npm test", false, ["1 failed"]),
    edit("src/login.ts"),
    edit("test/login.test.ts"),
    run("npm test", true, ["2 passed"]),
  ]);
  const fix = direct(session).steps.find((step) => step.spotlight);
  expect(fix?.data).toMatchObject({ path: "src/login.ts" });
});

test("new code is shown without its comments", () => {
  const add = (text: string) => ({ op: "+" as const, text });
  const lines = excerpt([["/** Adds. */", "function add(a, b) {", "", "  // Sum.", "  return a + b;", "}"].map(add)]);
  expect(lines.map((line) => line.text)).toEqual(["function add(a, b) {", "  return a + b;", "}"]);
});

test("what other subagents do is kept next to the steps the film shows", () => {
  const by = (agent: string, event: object) => ({ ...event, agent }) as never;
  const names = ["x", "y", "z"];
  const session = sessionOf([
    prompt("Split the work between three reviewers please"),
    ...names.map((child) => ({ kind: "agent", op: "spawned", role: `review ${child}`, child }) as never),
    ...Array.from({ length: 25 }, (_, round) => names.map((name) => by(name, edit(`src/${name}${round}.ts`, 10, 0)))).flat(),
    run("npm test", true, ["2 passed"]),
  ]);
  const { steps } = direct(session, { cut: "teaser" });
  for (const name of names) {
    const own = steps.filter((step) => step.agent === name).reduce((sum, step) => sum + (step.action === "edit" ? step.data.added : 0), 0);
    const aside = steps.flatMap((step) => step.meanwhile ?? []).filter((deed) => deed.agent === name);
    expect(aside.length).toBeGreaterThan(0);
    expect(own + aside.reduce((sum, deed) => sum + (deed.added ?? 0), 0)).toBe(250);
  }
  const shown = new Set(onScreenText(direct(session, { cut: "teaser" })).map(({ text }) => text));
  for (const step of steps) for (const deed of step.meanwhile ?? []) expect(shown).toContain(deed.text);
});

test("one busy subagent neither takes over the film nor makes it too long", () => {
  const by = (agent: string, event: object) => ({ ...event, agent }) as never;
  const busy = Array.from({ length: 60 }, (_, index) => by("busy", edit(`src/busy${index}.ts`, 30, 0)));
  const others = ["calm", "quiet"].flatMap((agent) => Array.from({ length: 4 }, (_, index) => by(agent, edit(`src/${agent}${index}.ts`, 6, 0))));
  const session = sessionOf([
    prompt("Split the work between three subagents please"),
    ...["busy", "calm", "quiet"].map((child) => ({ kind: "agent", op: "spawned", role: child, child }) as never),
    ...others,
    ...busy,
  ]);
  for (const cut of ["teaser", "standard", "deep"] as Cut[]) {
    const board = direct(session, { cut });
    expect(duration(board)).toBeLessThanOrEqual(LONGEST);
    // A teaser has no time to follow all three, but still shows each of them at work.
    const seen = (agent: string) => board.steps.some((step) => step.agent === agent || (cut === "teaser" && step.meanwhile?.some((deed) => deed.agent === agent)));
    expect(["busy", "calm", "quiet"].filter((agent) => !seen(agent))).toEqual([]);
  }
});

/** A session in which a number of subagents take turns at working, all day long. */
const crowd = (names: string[], rounds = 25) => {
  const by = (agent: string, event: object) => ({ ...event, agent }) as never;
  return sessionOf([
    prompt("Split the work between all of these subagents please"),
    ...names.map((child) => ({ kind: "agent", op: "spawned", role: `build ${child}`, child }) as never),
    ...Array.from({ length: rounds }, (_, round) => names.flatMap((name) => [by(name, edit(`src/${name}${round}.ts`, 10, 0)), by(name, read(`docs/${name}${round}.md`))])).flat(),
    run("npm test", true, ["2 passed"]),
  ]);
};

test("with three subagents or more, one step plays at a time, and with two they still play side by side", () => {
  const overlaps = (names: string[]) => {
    const board = direct(crowd(names));
    return [board.inTurn, schedule(board).some((slot, index, all) => index > 0 && slot.start < (all[index - 1]?.end ?? 0))];
  };
  expect(overlaps(["a", "b"])).toEqual([undefined, true]);
  expect(overlaps(["a", "b", "c"])).toEqual([true, false]);
  expect(overlaps(["a", "b", "c", "d", "e", "f"])).toEqual([true, false]);
});

test("a film about a crowd stays with a subagent for a while, and shows every one of them", () => {
  const names = ["a", "b", "c", "d", "e", "f"];
  const agents = direct(crowd(names)).steps.map((step) => step.agent).filter((agent) => agent !== "main");
  expect(new Set(agents)).toEqual(new Set(names));
  expect(agents.filter((agent, index) => index > 0 && agent !== agents[index - 1]).length).toBeLessThan(agents.length * 0.7);
});

test("the overview of a crowd keeps calm, and still adds up", () => {
  const names = ["a", "b", "c", "d", "e", "f"];
  const board = direct(crowd(names));
  const slots = schedule(board);
  for (const name of names) {
    const changes = board.steps.flatMap((step, index) => (step.meanwhile ?? []).filter((deed) => deed.agent === name).map(() => slots[index]?.start ?? 0));
    // Only the last step, which takes all that is left, may come sooner.
    const gaps = changes.slice(0, -1).flatMap((start, index) => (index > 0 ? [start - (changes[index - 1] as number)] : []));
    expect(Math.min(Infinity, ...gaps)).toBeGreaterThanOrEqual(1.99);
    const own = board.steps.reduce((sum, step) => sum + (step.agent === name && step.action === "edit" ? step.data.added : 0), 0);
    const aside = board.steps.flatMap((step) => step.meanwhile ?? []).filter((deed) => deed.agent === name);
    expect(own + aside.reduce((sum, deed) => sum + (deed.added ?? 0), 0)).toBe(250);
  }
  for (const step of board.steps.slice(0, -1)) expect(step.also?.length ?? 0).toBeLessThanOrEqual(4);
});

test("a subagent that joins a crowd later gets a step of its own for it", () => {
  const by = (agent: string, event: object) => ({ ...event, agent }) as never;
  const start = (child: string) => ({ kind: "agent", op: "spawned", role: child, child }) as never;
  const work = Array.from({ length: 4 }, (_, index) => ["a", "b"].map((name) => by(name, edit(`src/${name}${index}.ts`, 9)))).flat();
  const teams = (...events: never[]) => gather(sessionOf([prompt("Split the work up please"), ...events])).moments.flatMap((moment) => (moment.action === "spawn" ? [moment.data.agents.length] : []));
  expect(teams(start("a"), start("b"), start("c"), ...work)).toEqual([3]);
  expect(teams(start("a"), start("b"), ...work, start("c"), by("c", edit("src/c.ts")))).toEqual([2, 1]);
});

test("steps play one at a time when a storyboard asks for it, and as before when it does not", () => {
  const step = (agent: string, action = "read") => ({ action, agent, seconds: 1, data: { paths: ["a.ts"], total: 1 } });
  const steps = [{ action: "spawn", agent: "main", seconds: 1, data: { agents: ["a", "b"].map((id) => ({ id, name: id })) } }, step("a"), step("b"), step("a")];
  const starts = (more: object) => schedule({ steps, ...more } as never).map(({ start }) => start);
  expect(starts({})).toEqual([0, 1, 1, 2]);
  expect(starts({ inTurn: true })).toEqual([0, 1, 2, 3]);
});

test("no more than two edits show their code at once", () => {
  const step = (agent: string) => ({ action: "edit", agent, seconds: 2, data: { path: `${agent}.ts`, added: 1, removed: 0, lines: [{ op: "+", text: "x" }] } });
  const board = { steps: [{ action: "spawn", agent: "main", seconds: 1, data: { agents: ["a", "b", "c", "d"].map((id) => ({ id, name: id })) } }, ...["a", "b", "c", "d"].map(step)] };
  expect(schedule(board as never).map(({ start }) => start)).toEqual([0, 1, 1, 3, 3]);
});
