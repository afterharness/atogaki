import { describe, expect, test } from "vitest";
import { duration, onScreenText, Storyboard, type Cut, type Session, type Step } from "@atogaki/schema";
import { actsOf, direct, dropNoise, findStruggles, gather, labelPhases, phaseString, returnsIn, toAbstract } from "../src/index.js";
import { paceByAct } from "../src/pace.js";
import { codemod, edit, narrowPass, noChecks, prompt, read, run, search, sessionOf, stubborn, twoTasks, wandering } from "./helpers.js";

const CUTS: Cut[] = ["teaser", "standard", "deep"];
const FILMS: [string, Session][] = Object.entries({ stubborn: stubborn(6), wandering: wandering(), twoTasks: twoTasks(), narrowPass: narrowPass(), noChecks: noChecks(), codemod: codemod(60) });

const shape = (session: Session) => phaseString(actsOf(session.events, findStruggles(session.events)));
const by = (agent: string, event: object) => ({ ...event, agent }) as never;
const isLook = (step: Step) => step.action === "read" || step.action === "search" || step.action === "web";
const seconds = (steps: Step[]) => steps.reduce((sum, step) => sum + step.seconds, 0);

describe("phases", () => {
  test("a struggle is a loop of changing and checking", () => {
    const { events } = stubborn(3);
    expect(shape(stubborn(3))).toBe("E C V2 C V2 C V2 C V");
    expect(returnsIn(actsOf(events))).toBe(3);
  });

  test("a check or a new test shows where things stand before a change, and whether it worked after", () => {
    const session = sessionOf([read("src/a.ts"), edit("test/a.test.ts"), run("npm test", false), edit("src/a.ts"), edit("test/a.test.ts"), run("npm test", true), read("test/a.test.ts"), run("git commit -m 'fix: a'", true)]);
    expect(labelPhases(session.events).map(({ phase }) => phase)).toEqual(["explore", "explore", "explore", "change", "verify", "verify", "verify", "ship"]);
  });

  test("each request starts a task of its own, but not one that comes before any work", () => {
    const session = sessionOf([prompt("One"), prompt("Two"), edit("a.ts"), run("npm test", true), prompt("Three"), run("npm test", true), edit("b.ts")]);
    expect(labelPhases(session.events).map(({ task }) => task)).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(shape(session)).toBe("C V E C");
  });

  test("other commands and talk go with what is around them", () => {
    const session = sessionOf([prompt("Go"), edit("a.ts"), run("node a.js", true), { kind: "think" }, edit("b.ts"), run("npm test", true)]);
    const acts = actsOf(session.events);
    expect(phaseString(acts)).toBe("C2 V");
    expect(acts[0]?.events).toEqual(["e0", "e1", "e2", "e3", "e4"]);
  });

  test("several looks in a row are a return, and a single one is not", () => {
    expect(shape(sessionOf([edit("a.ts"), read("b.ts"), edit("c.ts")]))).toBe("C3");
    expect(shape(sessionOf([edit("a.ts"), read("b.ts"), search("x"), edit("c.ts")]))).toBe("C E2 C");
  });

  test("agents have acts of their own, and a new request does not interrupt a subagent", () => {
    const session = sessionOf([read("a.ts"), by("x", edit("x.ts")), read("b.ts"), prompt("And now"), by("x", run("npm test", true)), edit("c.ts")]);
    expect(actsOf(session.events).map(({ agent, phase, from, to }) => [agent, phase, from, to])).toEqual([["main", "explore", 0, 2], ["x", "change", 1, 1], ["main", "change", 3, 5], ["x", "verify", 4, 4]]);
  });

  test.each(FILMS)("every event of %s is in exactly one act", (_, { events }) => {
    expect(actsOf(events).flatMap((act) => act.events).sort()).toEqual(events.map(({ id }) => id).sort());
  });

  test.each(FILMS)("the struggles of %s are loops of its acts", (_, session) => {
    const events = dropNoise(session.events);
    const struggles = findStruggles(events);
    const acts = actsOf(events, struggles);
    const actOf = (id: string | undefined) => acts.find((act) => id !== undefined && act.events.includes(id));
    for (const { failures, fix, pass } of struggles.filter((item) => item.pass)) {
      for (const failure of failures) expect(actOf(failure.id)?.phase).toBe("verify");
      expect(actOf(fix?.id)?.phase).toBe("change");
      expect(actOf(pass?.id)).toMatchObject({ phase: "verify", turned: true });
    }
    expect(acts.filter((act) => act.turned)).toHaveLength(struggles.filter((item) => item.pass).length);
  });

  test("without verdicts there are checks, but nothing turns", () => {
    const { ok: _, ...unknown } = run("npm test", true);
    const { events } = sessionOf([read("a.ts"), edit("a.ts"), unknown, edit("a.ts"), unknown], { output: false, time: false });
    const acts = actsOf(events, findStruggles(events));
    expect(phaseString(acts)).toBe("E C V C V");
    expect(acts.some((act) => act.turned)).toBe(false);
  });
});

describe("films by act", () => {
  test.each(FILMS)("%s shows no step twice", (_, session) => {
    for (const cut of CUTS) {
      const from = direct(session, { cut }).steps.flatMap((step) => step.from ?? []);
      expect(new Set(from).size).toBe(from.length);
    }
  });

  test.each([["noChecks", noChecks()], ["codemod", codemod(60)], ["twoTasks", twoTasks()]])("no act is missing from %s", (_, session) => {
    const { acts, moments } = gather(session);
    const shown = new Set(direct(session).steps.flatMap((step) => step.from ?? []));
    const able = new Set(moments.flatMap((moment) => (moment.action === "prompt" ? [] : [moment.act])));
    for (const index of able) expect(acts[index]?.events.some((id) => shown.has(id))).toBe(true);
  });

  test("a long search takes up at most a third of the film, and the fix and the pass are in it", () => {
    for (const cut of CUTS) {
      const steps = direct(wandering(), { cut }).steps.slice(1, -1);
      expect(seconds(steps.filter(isLook))).toBeLessThanOrEqual(seconds(steps) / 3);
      const fix = steps.findIndex((step) => step.spotlight);
      expect(steps[fix]?.data).toMatchObject({ path: "src/sum.ts" });
      expect(steps.slice(fix).some((step) => step.action === "run" && step.data.ok)).toBe(true);
    }
  });

  test("each request keeps its fix, and one of them is the turning point", () => {
    const { steps } = direct(twoTasks());
    const edits = steps.flatMap((step) => (step.action === "edit" ? [step.data.path] : []));
    expect(edits).toEqual(expect.arrayContaining(["src/login.ts", "src/export.ts"]));
    expect(steps.filter((step) => step.spotlight).map((step) => step.data)).toMatchObject([{ path: "src/export.ts" }]);
  });

  test("a failure stays when the command that passed also made the commit", () => {
    const session = sessionOf([prompt("Fix the login redirect"), edit("src/routes.ts"), run("npm test", false), edit("src/login.ts"), run("npm test && git commit -m 'fix: redirect once'", true)]);
    expect(direct(session).steps.map((step) => step.action)).toEqual(["prompt", "edit", "run", "edit", "commit", "end"]);
  });

  test("a request with no work after it is not in the film for the sake of its act", () => {
    const chat = Array.from({ length: 6 }, (_, index) => [prompt(`And what do you think about idea ${index}?`), { kind: "say", text: "Sure." } as const]).flat();
    const work = Array.from({ length: 60 }, (_, index) => edit(`src/f${index}.ts`, 30, 2));
    const { steps } = direct(sessionOf([prompt("Rewrite all of these files"), ...work, run("npm test", true), ...chat]));
    expect(steps.filter((step) => step.action === "prompt").length).toBeLessThanOrEqual(2);
    expect(steps.some((step) => step.action === "run")).toBe(true);
  });

  test("a teaser keeps the turning point when other requests were hard too", () => {
    const task = (index: number) => [prompt(`Please fix part ${index} of the program`), edit(`src/p${index}.ts`, 20, 2), run("npm test", false), edit(`src/q${index}.ts`, 20, 2), run("npm test", true)];
    const hardest = [prompt("Please fix the last part as well"), edit("src/z.ts"), run("npm test", false), edit("src/z.ts"), run("npm test", false), edit("src/y.ts"), run("npm test", true)];
    const { steps } = direct(sessionOf([0, 1, 2, 3, 4, 5].flatMap(task).concat(hardest as never)), { cut: "teaser" });
    expect(steps.find((step) => step.spotlight)?.data).toMatchObject({ path: "src/y.ts" });
  });
});

describe("the phase of a step", () => {
  test("is that of its act, and a request or the ending has none", () => {
    const { steps } = direct(twoTasks());
    for (const step of steps) expect(step.phase === undefined).toBe(step.action === "prompt" || step.action === "end");
    expect(steps.filter((step) => step.action === "run").map(({ phase }) => phase)).toEqual(["verify", "verify", "verify", "verify", "verify"]);
    expect(steps.find((step) => step.spotlight)?.phase).toBe("change");
  });

  const spawn = (child: string) => ({ kind: "agent", op: "spawned", role: `do ${child}`, child }) as never;
  const spawned = (session: Session) => direct(session).steps.find((step) => step.action === "spawn");

  test("is what its subagents begin with when a step starts some, whatever is around it", () => {
    const commit = run("git commit -m 'feat: a'", true);
    expect(spawned(sessionOf([prompt("Go"), edit("a.ts"), commit, spawn("x"), by("x", edit("x.ts")), by("x", run("npm test", true))]))?.phase).toBe("change");
    expect(spawned(sessionOf([prompt("Go"), spawn("x"), by("x", read("x.ts")), by("x", edit("x.ts")), commit]))?.phase).toBe("explore");
  });

  test("is left out when nobody knows what the subagents did", () => {
    expect(spawned(sessionOf([prompt("Go"), edit("a.ts"), run("git commit -m 'feat: a'", true), spawn("x"), edit("b.ts")]))).not.toHaveProperty("phase");
  });

  test.each(FILMS)("adds nothing to what is on screen in %s, so text that was approved stays approved", (_, session) => {
    const board = direct(session);
    const without = { ...board, steps: board.steps.map(({ phase: _, ...step }) => step as Step) };
    expect(without).not.toEqual(board);
    expect(onScreenText(board)).toEqual(onScreenText(without));
  });

  test("stays in abstract mode, unless it is not one of the four", () => {
    const board = direct(wandering());
    const hidden = toAbstract(board);
    expect(() => Storyboard.parse(hidden)).not.toThrow();
    expect(hidden.steps.map(({ phase }) => phase)).toEqual(board.steps.map(({ phase }) => phase));
    const odd = { ...board, steps: board.steps.map((step) => ({ ...step, phase: "secret plan" }) as unknown as Step) };
    expect(JSON.stringify(toAbstract(odd))).not.toContain("secret");
  });
});

describe("pacing by act", () => {
  const session = sessionOf([
    prompt("Find the cause of the crash"),
    ...Array.from({ length: 40 }, (_, i) => [read(`src/${i}.ts`), read(`lib/${i}.ts`), search(`crash${i}`)]).flat(),
    ...Array.from({ length: 4 }, (_, i) => edit(`src/big${i}.ts`, 30, 2)),
    run("npm test", false),
    edit("src/crash.ts"),
    run("npm test", true),
  ]);

  test("exploring hands time to the turning point, and the film stays as long", () => {
    const steps = gather(session).moments.slice(1);
    const turning = new Set(steps.slice(-3));
    const paced = paceByAct(steps, (step) => turning.has(step), (step) => step.action === "read" || step.action === "search");
    expect(paced.reduce((sum, value) => sum + value, 0)).toBeCloseTo(steps.reduce((sum, step) => sum + step.seconds, 0));
    for (const [index, step] of steps.entries()) {
      if (turning.has(step)) expect(paced[index]).toBeGreaterThan(step.seconds);
      else expect(paced[index]).toBeLessThanOrEqual(step.seconds);
      expect(paced[index]).toBeGreaterThanOrEqual(0.3);
      expect(paced[index]).toBeLessThanOrEqual(5);
    }
  });

  test("a film without a turning point keeps its pace", () => {
    const steps = gather(noChecks()).moments;
    expect(paceByAct(steps, () => false, () => true)).toEqual(steps.map((step) => step.seconds));
  });

  test("a turning point that has its share already keeps its pace", () => {
    for (const step of direct(stubborn(6)).steps) if (step.action === "run") expect(step.seconds).toBe(0.85);
    expect(duration(direct(session))).toBeLessThanOrEqual(60);
  });
});
