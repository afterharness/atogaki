import { keyCommand } from "@atogaki/adapters";
import type { EventOf, SessionEvent, ShellClass } from "@atogaki/schema";

/** A run of failures of the same check, and how it ended. */
export interface Struggle {
  class: ShellClass;
  failures: EventOf<"shell">[];
  /** The first passing run afterwards; absent when it never passed. */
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
  if (event.class === "test" || event.class === "build" || event.class === "lint") return event.class;
  return keyCommand(event.command).split(" ").slice(0, 2).join(" ");
}

/**
 * Finds every failure streak in a session, in order of its first failure.
 *
 * Expects events in time order. Streaks are tracked per agent, so parallel
 * subagents do not appear to fix each other's tests.
 */
export function findStruggles(events: SessionEvent[]): Struggle[] {
  const open = new Map<string, Struggle>();
  const all: Struggle[] = [];
  const edits = new Map<string, EventOf<"edit">[]>();
  for (const event of events) {
    if (event.kind === "edit") edits.set(event.agent, [...(edits.get(event.agent) ?? []), event]);
    if (event.kind !== "shell" || event.ok === undefined) continue;
    const key = `${event.agent}\n${attempt(event)}`;
    const current = open.get(key);
    if (event.ok === false) {
      if (current) {
        current.failures.push(event);
      } else {
        const struggle: Struggle = { class: event.class, failures: [event] };
        open.set(key, struggle);
        all.push(struggle);
      }
    } else if (current) {
      current.pass = event;
      const from = events.indexOf(current.failures[0] as SessionEvent);
      const changes = (edits.get(event.agent) ?? []).filter((edit) => edit.op !== "create" && events.indexOf(edit) > from);
      const fix = changes.findLast((edit) => !TEST_FILE.test(edit.path)) ?? changes.at(-1);
      if (fix) current.fix = fix;
      open.delete(key);
    }
  }
  return all;
}
