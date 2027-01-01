import { basename, isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Step, Storyboard } from "@atogaki/schema";

/** What a step does, in the words of the transcript. */
export function detail(step: Step): string {
  switch (step.action) {
    case "prompt":
    case "commit":
      return "text" in step.data ? step.data.text : step.data.subject;
    case "read":
      return step.data.paths.join("  ");
    case "search":
      return step.data.query;
    case "edit":
      return `${step.data.path}  +${step.data.added} −${step.data.removed}`;
    case "run":
      return `${step.data.ok ? "✓" : "✗"} ${step.data.command}`;
    case "web":
      return step.data.host;
    case "spawn":
      return step.data.agents.map((agent) => agent.name).join(", ");
    case "end":
      return `${step.data.files} files  +${step.data.added} −${step.data.removed}`;
  }
}

/** What is different about one step. */
export interface StepChange {
  kind: "added" | "removed" | "changed";
  /** Its place in the storyboard that has it, from 1. The later storyboard if both do. */
  place: number;
  action: Step["action"];
  /** What it does, in the words of the transcript. */
  text: string;
  /** Its length before and after, if that changed. */
  seconds?: [number, number];
  /** Whether it is the turning point now, if that changed. */
  spotlight?: boolean;
  /** It comes earlier or later among the steps that both have. */
  moved?: boolean;
  /** The animation that it asks for now, or null for none, if that changed. */
  animation?: string | null;
  /** What it shows is different. */
  reworded?: boolean;
}

/** A part of the whole film that is different. */
export interface FilmChange {
  part: "title" | "cut" | "mode" | "pack" | "with" | "animations" | "theme" | "open" | "seed";
  /** Null for one that was not set. */
  from: string | null;
  to: string | null;
}

export interface Changes {
  steps: StepChange[];
  film: FilmChange[];
}

const PARTS: FilmChange["part"][] = ["title", "cut", "mode", "pack", "with", "animations", "theme", "open", "seed"];

/** A pack or theme of one's own is a path, and its last part says enough. */
const short = (value: unknown): string => (typeof value === "string" && isAbsolute(value) ? basename(value) : String(value));

/** A part as it is compared. The moment of a cold open follows from the steps, so that only the choice counts. */
const partOf = (board: Storyboard, part: FilmChange["part"]): unknown => (part === "open" ? board.open && (board.open.animation ?? "any") : board[part]);

const show = (value: unknown): string | null => (value === undefined ? null : Array.isArray(value) ? value.map(short).join(", ") : short(value));

/** Everything a step shows, whatever its timing. */
const content = ({ action, data, also, meanwhile }: Step) => ({ action, data, also: also ?? [], meanwhile: meanwhile ?? [] });

/**
 * Finds the steps that two storyboards share, as pairs of indexes.
 *
 * Ids cannot tell: planning again numbers other steps `s1`, `s2`, and so on.
 * The events that a step was made from can, and after those what it shows.
 * Only steps without events, such as those of an abstract storyboard, go by
 * their id in the end.
 */
function pair(before: Step[], after: Step[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const taken = new Set<number>();
  const events = (step: Step) => step.from ?? [];
  const rules: ((a: Step, b: Step) => boolean)[] = [
    (a, b) => events(a).length > 0 && isDeepStrictEqual(events(a), events(b)),
    (a, b) => isDeepStrictEqual(content(a), content(b)),
    (a, b) => events(a).some((id) => events(b).includes(id)),
    (a, b) => events(a).length === 0 && events(b).length === 0 && (a.id === b.id || a.action === "end"),
  ];
  for (const rule of rules) {
    for (const [index, step] of before.entries()) {
      if (pairs.has(index)) continue;
      const match = after.findIndex((other, at) => !taken.has(at) && other.action === step.action && rule(step, other));
      if (match < 0) continue;
      pairs.set(index, match);
      taken.add(match);
    }
  }
  return pairs;
}

/** The members of the longest rising run in a list, which are the ones that did not move. */
function inOrder(list: number[]): Set<number> {
  const runs: number[][] = [];
  for (const [index, value] of list.entries()) {
    const best = runs.slice(0, index).filter((run) => (run.at(-1) as number) < value).reduce<number[]>((a, b) => (b.length > a.length ? b : a), []);
    runs.push([...best, value]);
  }
  return new Set(runs.reduce<number[]>((a, b) => (b.length > a.length ? b : a), []));
}

/** Tells what was done to a storyboard to get another one, step by step. */
export function compareBoards(before: Storyboard, after: Storyboard): Changes {
  const pairs = pair(before.steps, after.steps);
  const origins = new Map([...pairs].map(([from, to]) => [to, from]));
  const still = inOrder([...pairs].sort(([a], [b]) => a - b).map(([, to]) => to));
  const describe = (kind: StepChange["kind"], step: Step, index: number): StepChange => ({ kind, place: index + 1, action: step.action, text: detail(step) });

  const removed = before.steps.flatMap((step, index) => (pairs.has(index) ? [] : [describe("removed", step, index)]));
  const rest = after.steps.flatMap((step, index): StepChange[] => {
    const origin = origins.get(index);
    const old = origin === undefined ? undefined : before.steps[origin];
    if (!old) return [describe("added", step, index)];
    const changed = {
      ...(old.seconds === step.seconds ? {} : { seconds: [old.seconds, step.seconds] as [number, number] }),
      ...((old.spotlight ?? false) === (step.spotlight ?? false) ? {} : { spotlight: step.spotlight ?? false }),
      ...(old.animation === step.animation ? {} : { animation: step.animation ?? null }),
      ...(still.has(index) ? {} : { moved: true }),
      ...(isDeepStrictEqual(content(old), content(step)) ? {} : { reworded: true }),
    };
    return Object.keys(changed).length > 0 ? [{ ...describe("changed", step, index), ...changed }] : [];
  });
  const film = PARTS.flatMap((part): FilmChange[] =>
    isDeepStrictEqual(partOf(before, part), partOf(after, part)) ? [] : [{ part, from: show(partOf(before, part)), to: show(partOf(after, part)) }]);
  return { steps: [...removed, ...rest], film };
}

/** The changes in a few words, such as "2 steps removed, 1 retimed, look". Empty when there are none. */
export function summarize({ steps, film }: Changes): string {
  const counts: [number, string][] = [
    [steps.filter(({ kind }) => kind === "added").length, "added"],
    [steps.filter(({ kind }) => kind === "removed").length, "removed"],
    [steps.filter(({ seconds }) => seconds).length, "retimed"],
    [steps.filter(({ moved }) => moved).length, "moved"],
    [steps.filter(({ reworded }) => reworded).length, "with other text"],
  ];
  const given = counts.filter(([count]) => count > 0).map(([count, what], index) => `${count}${index === 0 ? (count === 1 ? " step" : " steps") : ""} ${what}`);
  if (steps.some(({ spotlight }) => spotlight !== undefined)) given.push("other spotlight");
  if (steps.some(({ animation }) => animation !== undefined)) given.push("other animations");
  if (film.length > 0) given.push(`other ${film.map(({ part }) => (part === "with" ? "joining packs" : part === "open" ? "cold open" : part)).join(", ")}`);
  return given.join(", ");
}
