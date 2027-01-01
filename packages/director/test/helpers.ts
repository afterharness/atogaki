import { classify } from "@atogaki/adapters";
import type { Header, Session, SessionEvent } from "@atogaki/schema";

type Loose<T> = T extends SessionEvent ? Omit<T, "id" | "agent" | "t"> & Partial<Pick<T, "id" | "agent" | "t">> : never;

/** Builds a session from bare events, spaced `gap` milliseconds apart. */
export function sessionOf(
  events: Loose<SessionEvent>[],
  fidelity: Partial<Header["fidelity"]> = {},
  gap = 1000,
): Session {
  return {
    header: {
      v: 1,
      harness: "test",
      session: "s1",
      fidelity: { time: true, output: true, hunks: true, agents: true, ...fidelity },
    },
    events: events.map(
      (event, index) => ({ id: `e${index}`, agent: "main", t: index * gap, ...event }) as SessionEvent,
    ),
  };
}

export const prompt = (text: string) => ({ kind: "prompt", text }) as const;
export const read = (path: string) => ({ kind: "read", path }) as const;
export const search = (query: string, hits?: number) =>
  ({ kind: "search", query, ...(hits === undefined ? {} : { hits }) }) as const;
export const edit = (path: string, added = 1, removed = 1) =>
  ({
    kind: "edit",
    path,
    op: "modify",
    added,
    removed,
    hunks: [
      [
        ...Array.from({ length: removed }, (_, i) => ({ op: "-" as const, text: `  old line ${i} of ${path}` })),
        ...Array.from({ length: added }, (_, i) => ({ op: "+" as const, text: `  new line ${i} of ${path}` })),
      ],
    ],
  }) as const;
export const run = (command: string, ok: boolean, tail: string[] = []) =>
  ({ kind: "shell", command, ok, exit: ok ? 0 : 1, class: classify(command), tail }) as const;

/** A one-line fix that took several failed attempts. */
export const stubborn = (tries: number) =>
  sessionOf(
    [
      prompt("Fix the login redirect"),
      read("src/login.ts"),
      ...Array.from({ length: tries }, () => [
        edit("src/login.ts"),
        run("npm test", false, ["FAIL login.test.ts", "expected 302, got 200"]),
        read("src/login.ts"),
      ]).flat(),
      edit("src/login.ts"),
      run("npm test", true, ["12 passed"]),
    ],
    {},
    90_000,
  );

/** A clean mechanical change across many files. */
export const codemod = (files: number) =>
  sessionOf(
    [
      prompt("Rename the logger everywhere"),
      ...Array.from({ length: files }, (_, i) => edit(`src/f${i}.ts`)),
      run("npm test", true),
    ],
    {},
    2000,
  );

/** The whole suite fails, and only one of its files is run again after the fix. */
export const narrowPass = () =>
  sessionOf([
    prompt("Fix the failing test suite"),
    read("src/login.ts"),
    run("npx vitest run", false, ["Tests  3 failed | 9 passed (12)"]),
    edit("src/login.ts"),
    run("npx vitest run test/login.test.ts", true, ["Tests  2 passed (2)"]),
  ]);

/** Looks around for most of the session, and then fixes the problem in a few steps. */
export const wandering = () =>
  sessionOf(
    [
      prompt("Find out why the totals are wrong"),
      ...Array.from({ length: 35 }, (_, i) => [read(`src/area${i % 7}/file${i}.ts`), search(`total${i}`, i)]).flat(),
      ...Array.from({ length: 8 }, (_, i) => [edit(`src/totals${i % 3}.ts`, 4, 2), run("npm test", false, [`Tests  ${8 - i} failed (20)`])]).flat(),
      read("src/totals0.ts"),
      edit("src/sum.ts", 2, 1),
      run("npm test", true, ["Tests  20 passed (20)"]),
      ...Array.from({ length: 6 }, (_, i) => edit(`src/cleanup${i}.ts`, 6, 3)),
      run("git commit -qm 'fix: count every row once'", true),
    ],
    {},
    20_000,
  );

/** Two requests, each with a failure and a fix of its own. */
export const twoTasks = () =>
  sessionOf(
    [
      prompt("Fix the login redirect first please"),
      read("src/login.ts"),
      edit("src/routes.ts", 3, 1),
      run("npm test", false, ["Tests  1 failed (9)"]),
      edit("src/login.ts", 2, 1),
      run("npm test", true, ["Tests  9 passed (9)"]),
      prompt("Now make the export include the header row"),
      read("src/export.ts"),
      edit("src/rows.ts", 3, 1),
      run("npm test", false, ["Tests  2 failed (11)"]),
      edit("src/table.ts", 3, 1),
      run("npm test", false, ["Tests  1 failed (11)"]),
      edit("src/export.ts", 2, 1),
      run("npm test", true, ["Tests  11 passed (11)"]),
    ],
    {},
    60_000,
  );

/** Work without any test, build, or lint run. */
export const noChecks = () =>
  sessionOf(
    [
      prompt("Write a guide for new contributors"),
      ...Array.from({ length: 12 }, (_, i) => read(`docs/page${i}.md`)),
      search("contributing", 3),
      ...Array.from({ length: 6 }, (_, i) => edit(`docs/guide${i}.md`, 10 + 20 * i, 2)),
      read("docs/index.md"),
      read("docs/page3.md"),
      edit("src/links.ts", 30, 5),
      run("git commit -qm 'docs: add a guide'", true),
    ],
    {},
    30_000,
  );
