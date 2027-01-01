import { describe, expect, test } from "vitest";
import type { Session } from "@atogaki/schema";
import { actsOf, dropNoise, findStruggles, labelPhases, phaseString, returnsIn } from "../src/index.js";
import { codemod, edit, narrowPass, noChecks, prompt, read, run, search, sessionOf, stubborn, twoTasks, wandering } from "./helpers.js";

const FILMS: [string, Session][] = Object.entries({ stubborn: stubborn(6), wandering: wandering(), twoTasks: twoTasks(), narrowPass: narrowPass(), noChecks: noChecks(), codemod: codemod(60) });

const shape = (session: Session) => phaseString(actsOf(session.events, findStruggles(session.events)));
const by = (agent: string, event: object) => ({ ...event, agent }) as never;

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
