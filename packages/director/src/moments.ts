import { keyCommand, splitCommand } from "@atogaki/adapters";
import { cropLine, type EventOf, type FileChange, type Session, type SessionEvent, type ShellClass, type StepOf } from "@atogaki/schema";
import { dropNoise } from "./noise.js";
import { actsOf, type Act } from "./phases.js";
import { commitSubjects } from "./slice.js";
import { hiddenEdit, readableEdit } from "./pace.js";
import { CHECKS } from "./scope.js";
import { findStruggles, TEST_FILE, type Struggle } from "./struggle.js";
import { clip, excerpt, outputLines, shortenPrompt } from "./text.js";

type Kind = "prompt" | "read" | "search" | "edit" | "run" | "web" | "commit" | "spawn";

/** A possible step: what it would show, when it happened, and how much it matters. */
export type Moment = {
  [K in Kind]: {
    action: K;
    data: StepOf<K>["data"];
    agent: string;
    /** Position of its first event. The film keeps this order. */
    at: number;
    rank: number;
    /** Seconds it takes to play. */
    seconds: number;
    from: string[];
    /** Index of the act it begins in. */
    act: number;
    /** The edit that turned a failing check around. Each task of the session can have one. */
    fix?: boolean;
    /** The fix that the film is about. There is never more than one. */
    spotlight?: boolean;
    /** The run of a check behind it, which says what was checked. A commit has one when the same command ran the check first. */
    check?: EventOf<"shell">;
  };
}[Kind];

/** Most files one step visits. More would only be a blur. */
const VISITS = 7;

/** Most subagents a film can follow. */
const AGENTS = 6;

/** Subagents from which on a film shows one thing at a time. Two can still be followed side by side. */
export const CROWD = 3;

/** Moments after which the subagents that were started are well on their way. */
const UNDERWAY = 4;

const DOCS = /\.(md|mdx|txt|json|ya?ml|toml|cfg|ini|env|gitignore|svg|csv|jsonl)$/i;

/** Worth of a command that is not a check, by what it is for. */
const RUNS: Partial<Record<ShellClass, number>> = { install: 26, run: 18, other: 3, git: -4 };

/** Total change per file, largest first. */
export function fileChanges(edits: { path: string; added: number; removed: number; created?: boolean | undefined }[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const { path, added, removed, created } of edits) {
    const file = files.get(path) ?? { path, added: 0, removed: 0, ...(created ? { created } : {}) };
    file.added += added;
    file.removed += removed;
    files.set(path, file);
  }
  return [...files.values()].sort((a, b) => b.added + b.removed - (a.added + a.removed));
}

function runData(event: EventOf<"shell">, command: string, ok: boolean): StepOf<"run">["data"] {
  const mixed = splitCommand(event.command).filter((part) => part.joiner !== "|" && !/^(cd|echo|export|sleep)\b/.test(part.text)).length > 1;
  return {
    command: cropLine(command),
    class: event.class,
    ok,
    exit: event.exit === 0 && !ok ? null : (event.exit ?? null),
    output: outputLines(event.tail ?? [], ok, ok ? 1 : 2, mixed),
  };
}

/** Everything the director needs to know about a session. */
export interface Material {
  events: SessionEvent[];
  moments: Moment[];
  acts: Act[];
  /** The struggle that is the turning point, and the positions of its first failure and its pass, if it has one. */
  struggle: Struggle | undefined;
  turning: { agent: string; from: number; to: number } | undefined;
  files: FileChange[];
  /** Whether the last test or build passed, and left no failure of its kind open. */
  ok: boolean;
}

/** How much a struggle has to tell. */
const weight = (item: Struggle) => (item.pass ? 100 : 0) + (item.fix ? (TEST_FILE.test(item.fix.path) ? 10 : 50) : 0) + (CHECKS.has(item.class) ? 200 : 0) + item.failures.length;

/** The one that has the most to tell, and the first of several like it. */
const heaviest = (struggles: Struggle[]) => struggles.reduce<Struggle | undefined>((top, item) => (!top || weight(item) > weight(top) ? item : top), undefined);

/**
 * The struggles that the film tells from failure to pass: the heaviest of each
 * task, as each request of the person can have a story of its own.
 *
 * @param taskOf the task that an event belongs to.
 * @returns the heaviest of all, which is the turning point of the film, and
 * those of the other tasks, if a change made their check pass.
 */
function arcsOf(struggles: Struggle[], taskOf: (event: SessionEvent) => number | undefined): { main: Struggle | undefined; others: Struggle[] } {
  const main = heaviest(struggles.filter((item) => item.pass || CHECKS.has(item.class)));
  const tasks = new Map<number | undefined, Struggle[]>();
  for (const item of struggles) {
    if (!item.pass || !item.fix || !CHECKS.has(item.class)) continue;
    const task = taskOf(item.pass);
    tasks.set(task, [...(tasks.get(task) ?? []), item]);
  }
  if (main?.pass) tasks.delete(taskOf(main.pass));
  return { main, others: [...tasks.values()].flatMap((items) => heaviest(items) ?? []) };
}

/**
 * Folds a session's events into moments, in the order they happened.
 *
 * Neighbors that belong together become one: files read in a row, edits to
 * the same file in a row, agents started together. Everything else stays
 * separate, so a test that fails, an edit, and the test failing again play
 * exactly like that. Talking and thinking are left out, since there is
 * nothing to see.
 *
 * @param hidden whether the code will be hidden. Then edits last as long as
 * they are worth watching, since nobody can read them.
 */
export function gather(session: Session, hidden = false): Material {
  const events = dropNoise(session.events);
  const struggles = findStruggles(events);
  const acts = actsOf(events, struggles);
  const actAt = new Map(acts.flatMap((act, index) => act.events.map((id) => [id, index] as const)));
  const { main, others } = arcsOf(struggles, ({ id }) => acts[actAt.get(id) ?? 0]?.task);
  const fixes = new Set(others.map((item) => item.fix?.id));
  const turns = new Set(others.flatMap((item) => [item.pass?.id, item.failures.at(-1)?.id]));
  const passes = new Set(struggles.flatMap((item) => (item.pass ? [item.pass.id] : [])));
  const moments: Moment[] = [];
  const known = new Set(["main"]);
  const edits: { group: EventOf<"edit">[]; moment: Extract<Moment, { action: "edit" }> }[] = [];

  /** The latest moment of an agent, if it is of the given kind. */
  const latest = <K extends Kind>(agent: string, action: K) => {
    const last = moments.findLast((moment) => moment.agent === agent);
    return last?.action === action ? (last as Extract<Moment, { action: K }>) : undefined;
  };

  for (const [at, event] of events.entries()) {
    const { id, agent } = event;
    if (!known.has(agent)) continue;
    const act = actAt.get(id) ?? 0;
    const early = at < events.length / 4 ? 8 : 0;
    switch (event.kind) {
      case "prompt": {
        const text = shortenPrompt(event.text);
        if (agent !== "main" || !text) break;
        const words = text.split(/\s+/).length;
        moments.push({ action: "prompt", data: { text }, agent, at, act, from: [id], rank: words >= 4 ? 50 : 20, seconds: Math.min(2.4, 1 + words * 0.06) });
        break;
      }
      case "read": {
        const last = latest(agent, "read");
        if (last && last.data.paths.length < VISITS) {
          last.from.push(id);
          if (last.data.paths.includes(event.path)) break;
          last.data.paths.push(event.path);
          last.data.total++;
          last.rank += 2;
          last.seconds = 0.35 + 0.15 * last.data.paths.length;
          break;
        }
        moments.push({ action: "read", data: { paths: [event.path], total: 1 }, agent, at, act, from: [id], rank: 28 + early, seconds: 0.5 });
        break;
      }
      case "search": {
        const last = latest(agent, "search");
        const better = !last || (event.hits ?? 0) > (last.data.hits ?? 0);
        const data = { query: cropLine(event.query, 0, 48), hits: event.hits ?? null, paths: [] as string[] };
        if (last) {
          last.from.push(id);
          if (better) last.data = data;
        } else {
          moments.push({ action: "search", data, agent, at, act, from: [id], rank: 30 + early, seconds: 0.8 });
        }
        break;
      }
      case "edit": {
        const spotlight = main?.fix?.id === id;
        const fix = spotlight || fixes.has(id);
        const open = edits.at(-1);
        const joins = open && latest(agent, "edit") === open.moment && open.moment.data.path === event.path && !fix && !open.moment.fix;
        const group = joins ? [...open.group, event] : [event];
        const [first] = group as [EventOf<"edit">];
        const added = group.reduce((sum, item) => sum + item.added, 0);
        const removed = group.reduce((sum, item) => sum + item.removed, 0);
        // Later edits may rewrite earlier ones, so their hunks cannot be shown as one patch.
        const largest = group.reduce((top, item) => (item.hunks?.length && item.added + item.removed > (top.hunks?.length ? top.added + top.removed : -1) ? item : top));
        const size = Math.log(1 + added + removed);
        const moment: Extract<Moment, { action: "edit" }> = {
          action: "edit",
          data: { path: event.path, added, removed, ...(first.op === "create" ? { created: true } : {}), lines: excerpt(largest.hunks ?? []) },
          agent,
          at: joins ? open.moment.at : at,
          act: joins ? open.moment.act : act,
          from: group.map((item) => item.id),
          rank: spotlight ? 95 : fix ? 84 : 36 + 4 * size - (DOCS.test(event.path) ? 12 : 0) - (TEST_FILE.test(event.path) ? 6 : 0),
          seconds: 0,
          ...(fix ? { fix } : {}),
          ...(spotlight ? { spotlight } : {}),
        };
        moment.seconds = (hidden ? hiddenEdit : readableEdit)(moment.data, spotlight);
        if (joins) {
          moments[moments.indexOf(open.moment)] = moment;
          edits.pop();
        } else {
          moments.push(moment);
        }
        edits.push({ group, moment });
        break;
      }
      case "shell": {
        if (event.ok === undefined) break;
        const subject = event.ok ? commitSubjects(event.command).at(-1) : undefined;
        if (subject) {
          moments.push({ action: "commit", data: { subject: clip(subject, 90) }, agent, at, act, from: [id], rank: 46, seconds: 0.7, ...(CHECKS.has(event.class) ? { check: event } : {}) });
          break;
        }
        const isCheck = CHECKS.has(event.class);
        const turning = main?.pass?.id === id || main?.failures.at(-1)?.id === id;
        // A script fed through a pipe has no name to show.
        const command = keyCommand(event.command);
        if (/^\S+( -\w+)* -$/.test(command)) break;
        const rank = turning ? 92 : turns.has(id) ? 80 : isCheck ? (event.ok ? (passes.has(id) ? 56 : 38) : 60) : (RUNS[event.class] ?? 0) + (event.ok ? 0 : 8);
        moments.push({ action: "run", data: runData(event, command, event.ok), agent, at, act, from: [id], rank, seconds: isCheck ? 0.85 : 0.5, ...(isCheck ? { check: event } : {}) });
        break;
      }
      case "net": {
        const last = latest(agent, "web");
        if (last?.data.host === event.host) {
          last.from.push(id);
          break;
        }
        moments.push({ action: "web", data: { method: event.method, host: event.host, status: event.status ?? null }, agent, at, act, from: [id], rank: 28, seconds: 0.7 });
        break;
      }
      case "agent": {
        if (event.op !== "spawned" || !event.child || known.size > AGENTS) break;
        known.add(event.child);
        const added = { id: event.child, name: cropLine(event.role, 0, 24) };
        const last = latest(agent, "spawn");
        const later = last ? moments.length - 1 - moments.indexOf(last) : 0;
        // In a crowd, one that starts when others are well on their way would seem to do nothing until then.
        if (last && (known.size <= CROWD || later < UNDERWAY)) {
          last.data.agents.push(added);
          last.from.push(id);
        } else {
          moments.push({ action: "spawn", data: { agents: [added] }, agent, at, act, from: [id], rank: 90, seconds: 0.9 });
        }
        break;
      }
    }
  }
  const lastCheck = events.findLast((event) => event.kind === "shell" && event.agent === "main" && event.ok !== undefined && ["test", "build"].includes(event.class));
  const changes = events.flatMap((event) => (event.kind === "edit" ? [{ ...event, created: event.op === "create" }] : []));
  const stillFails = struggles.some((item) => !item.pass && item.failures[0]?.agent === "main" && lastCheck?.kind === "shell" && item.class === lastCheck.class);
  const position = (event: SessionEvent | undefined) => events.findIndex((other) => other === event);
  const turning = main?.fix && main.pass ? { agent: main.pass.agent, from: position(main.failures[0]), to: position(main.pass) } : undefined;
  return { events, moments, acts, struggle: main, turning, files: fileChanges(changes), ok: lastCheck?.ok !== false && !stillFails };
}
