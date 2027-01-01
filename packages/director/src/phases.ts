import type { SessionEvent } from "@atogaki/schema";
import { isNoise } from "./noise.js";
import { CHECKS } from "./scope.js";
import { commitSubjects } from "./slice.js";
import { TEST_FILE, type Struggle } from "./struggle.js";

/** What an agent is busy with: finding its way, changing code, seeing whether that worked, or handing it in. */
export type Phase = "explore" | "change" | "verify" | "ship";

/** A stretch of a session in which one agent stays in one phase. */
export interface Act {
  phase: Phase;
  agent: string;
  /** Which request of the person it belongs to, from 0. */
  task: number;
  /** Positions of its first and its last event. Those of other agents can lie in between. */
  from: number;
  to: number;
  /** Ids of its events, so that an act can always be traced back to the session. */
  events: string[];
  /** Events that have a phase of their own. Talk, and commands that could be anything, do not count. */
  size: number;
  /** Lines gained and lost in it. */
  lines: number;
  /** Whether a check passes in it that had failed before, thanks to a change. */
  turned: boolean;
}

/** An event's own phase, or null when it goes with whatever is around it, and the task it belongs to. */
export interface Label {
  phase: Phase | null;
  task: number;
}

const TALK = new Set<SessionEvent["kind"]>(["prompt", "say", "think", "plan", "gate"]);

/** Whether an edit is to the code itself, and not to a test or to something nobody wrote by hand. */
const isPatch = (event: SessionEvent): boolean => event.kind === "edit" && event.ok !== false && !isNoise(event.path) && !TEST_FILE.test(event.path);

/** @param patched whether the agent has changed the code since its task began. */
function phaseOf(event: SessionEvent, patched: boolean): Phase | null {
  switch (event.kind) {
    case "read":
      return patched && TEST_FILE.test(event.path) ? "verify" : "explore";
    case "search":
    case "net":
      return "explore";
    case "edit":
      if (isPatch(event)) return "change";
      // Before the code changes, a test is written to see the problem, and after that to see that it is gone.
      return isNoise(event.path) || event.ok === false ? null : patched ? "verify" : "explore";
    case "shell":
      if (event.ok !== false && commitSubjects(event.command).length > 0) return "ship";
      return CHECKS.has(event.class) ? (patched ? "verify" : "explore") : null;
    default:
      return null;
  }
}

/**
 * Labels every event with a phase, by fixed rules and without a model.
 *
 * What an event means depends on whether its agent has changed the code yet:
 * a test run before that shows where things stand, and one after it checks the
 * change. Each new request of the person starts that over for the main agent.
 * Follows the method of Graphectory (arXiv 2512.02393), which tells
 * localization, patching, and validation apart.
 */
export function labelPhases(events: SessionEvent[]): Label[] {
  const patched = new Set<string>();
  let task = 0;
  let begun = false;
  return events.map((event) => {
    if (event.kind === "prompt" && event.agent === "main" && begun) {
      task++;
      begun = false;
      patched.delete("main");
    }
    if (!TALK.has(event.kind)) begun = true;
    const phase = phaseOf(event, patched.has(event.agent));
    if (isPatch(event)) patched.add(event.agent);
    return { phase, task };
  });
}

/** Whether an event is only a look at something. One on its own does not interrupt an act. */
const isLook = (event: SessionEvent): boolean => event.kind === "read" || event.kind === "search" || event.kind === "net";

/**
 * Folds a session into acts, in the order they begin. Every event is in one.
 *
 * Events in a row with the same phase become one act, for each agent on its
 * own. A single look between two acts goes with the one before it, as reading
 * a file again after a failure is no return to exploring. A new request always
 * starts a new act for the main agent, while subagents carry on.
 *
 * @param struggles those of the same events, which say where a result turned.
 */
export function actsOf(events: SessionEvent[], struggles: Struggle[] = []): Act[] {
  const labels = labelPhases(events);
  const turns = new Set(struggles.flatMap((item) => (item.pass && item.fix && CHECKS.has(item.class) ? [item.pass.id] : [])));
  /** The acts of each agent. Those without a phase still wait for their first event that has one. */
  const acts = new Map<string, (Omit<Act, "phase"> & { phase: Phase | null; stray: boolean })[]>();
  for (const [at, event] of events.entries()) {
    const { phase, task } = labels[at] as Label;
    const own = acts.get(event.agent) ?? [];
    acts.set(event.agent, own);
    let act = own.at(-1);
    const isNewTask = act !== undefined && event.agent === "main" && act.task !== task;
    if (!act || isNewTask || (phase && act.phase && act.phase !== phase)) {
      act = { phase, agent: event.agent, task, from: at, to: at, events: [], size: 0, lines: 0, turned: false, stray: false };
      own.push(act);
    }
    act.phase ??= phase;
    act.to = at;
    act.events.push(event.id);
    if (phase) act.stray = ++act.size === 1 && isLook(event);
    if (event.kind === "edit") act.lines += event.added + event.removed;
    if (turns.has(event.id)) act.turned = true;
  }
  const whole = [...acts.values()].flatMap((own) => {
    const kept: typeof own = [];
    for (const act of own) {
      const last = kept.at(-1);
      if (!last || (last.task !== act.task && act.agent === "main") || !(act.stray || act.phase === last.phase)) {
        kept.push(act);
        continue;
      }
      last.to = act.to;
      for (const id of act.events) last.events.push(id);
      last.size += act.size;
      last.lines += act.lines;
      last.turned ||= act.turned;
    }
    return kept;
  });
  return whole.map(({ stray: _, ...act }) => ({ ...act, phase: act.phase ?? "explore" })).sort((a, b) => a.from - b.from);
}

const LETTERS: Record<Phase, string> = { explore: "E", change: "C", verify: "V", ship: "S" };

/** Acts in short, such as `E5 C2 V`: a letter for each phase, and how many events it has if there are more than one. For tests and reports only. */
export const phaseString = (acts: Act[]): string => acts.map(({ phase, size }) => `${LETTERS[phase]}${size > 1 ? size : ""}`).join(" ");

/**
 * How often an agent went back a phase within a task: from changing code to
 * exploring again, or from checking it to changing it. Sessions that do not go
 * well have more of these. For tests and reports only.
 */
export function returnsIn(acts: Act[]): number {
  const last = new Map<string, Act>();
  return acts.filter((act) => {
    const before = last.get(act.agent);
    last.set(act.agent, act);
    return before?.task === act.task && ((before.phase === "change" && act.phase === "explore") || (before.phase === "verify" && act.phase === "change"));
  }).length;
}
