import { keyCommand } from "@ekonte/adapters";
import type { EventOf, SessionEvent, ShellClass } from "@ekonte/schema";

/** A run of failures of the same check, and how it ended. */
export interface Struggle {
  class: ShellClass;
  failures: EventOf<"shell">[];
  /** The first passing run afterwards; absent when it never passed. */
  pass?: EventOf<"shell">;
  /** The last change to existing code before that pass: what turned it around. */
  fix?: EventOf<"edit">;
}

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
  const lastEdit = new Map<string, EventOf<"edit">>();
  for (const event of events) {
    if (event.kind === "edit") lastEdit.set(event.agent, event);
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
      const fix = lastEdit.get(event.agent);
      const first = current.failures[0] as SessionEvent;
      if (fix && fix.op !== "create" && events.indexOf(fix) > events.indexOf(first)) current.fix = fix;
      open.delete(key);
    }
  }
  return all;
}
