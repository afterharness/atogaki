import { keyCommand } from "@atogaki/adapters";
import type { EventOf, SessionEvent, ShellClass } from "@atogaki/schema";
import { CHECKS, covers, scopeOf } from "./scope.js";

/** A run of failures of the same check, and how it ended. */
export interface Struggle {
  class: ShellClass;
  failures: EventOf<"shell">[];
  /** The passing run that settled the last of them; absent when that never happened. */
  pass?: EventOf<"shell">;
  /**
   * The last change to existing code before that pass: what turned it around.
   * A change to a test only counts when nothing else was changed.
   */
  fix?: EventOf<"edit">;
}

export const TEST_FILE = /(^|\/)(tests?|spec|__tests__|fixtures)\/|\.(test|spec)\.|_test\./;

/**
 * What makes two commands attempts at the same thing. Checks match by class,
 * since agents rephrase them constantly; other commands match by program.
 */
function attempt(event: EventOf<"shell">): string {
  if (CHECKS.has(event.class)) return event.class;
  return keyCommand(event.command).split(" ").slice(0, 2).join(" ");
}

/** A struggle that is not over, with the failures that nothing has settled yet. */
interface Open {
  struggle: Struggle;
  from: number;
  unsettled: EventOf<"shell">[];
}

/**
 * Finds every failure streak in a session, in order of its first failure.
 *
 * A pass settles the failures whose files it looked at too. One test file
 * that passes says nothing about the rest of a suite that failed, so the
 * streak goes on until every failure in it is settled.
 *
 * Expects events in time order. Streaks are tracked per agent, so parallel
 * subagents do not appear to fix each other's tests.
 */
export function findStruggles(events: SessionEvent[]): Struggle[] {
  const open = new Map<string, Open>();
  const all: Struggle[] = [];
  const edits = new Map<string, { at: number; event: EventOf<"edit"> }[]>();
  for (const [at, event] of events.entries()) {
    if (event.kind === "edit") {
      const own = edits.get(event.agent) ?? [];
      own.push({ at, event });
      edits.set(event.agent, own);
    }
    if (event.kind !== "shell" || event.ok === undefined) continue;
    // Most commands succeed while nothing is failing, and need no closer look.
    if (event.ok && open.size === 0) continue;
    const key = `${event.agent}\n${attempt(event)}`;
    const current = open.get(key);
    if (event.ok === false) {
      if (current) {
        current.struggle.failures.push(event);
        current.unsettled.push(event);
      } else {
        const struggle: Struggle = { class: event.class, failures: [event] };
        open.set(key, { struggle, from: at, unsettled: [event] });
        all.push(struggle);
      }
    } else if (current) {
      current.unsettled = current.unsettled.filter((failure) => !covers(scopeOf(event), scopeOf(failure)));
      if (current.unsettled.length > 0) continue;
      current.struggle.pass = event;
      const changes = (edits.get(event.agent) ?? []).filter((edit) => edit.event.op !== "create" && edit.at > current.from).map((edit) => edit.event);
      const fix = changes.findLast((edit) => !TEST_FILE.test(edit.path)) ?? changes.at(-1);
      if (fix) current.struggle.fix = fix;
      open.delete(key);
    }
  }
  return all;
}
