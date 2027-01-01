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
