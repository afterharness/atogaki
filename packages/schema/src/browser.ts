import type { DiffLine } from "./event.js";
import type { Step, Storyboard } from "./storyboard.js";

export type * from "./event.js";
export type * from "./storyboard.js";
export type * from "./theme.js";

/** Harnesses by the names people know them by. */
export const HARNESSES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", opencode: "OpenCode", pi: "Pi", copilot: "Copilot CLI", antigravity: "Antigravity", cursor: "Cursor", grok: "Grok Build" };

/** The name to show for a harness. One that is not known goes by its id. */
export const harnessName = (id: string): string => HARNESSES[id] ?? id;

/** Fits a line to `max` characters by sliding a window over `focus`. */
export function cropLine(text: string, focus = 0, max = 52): string {
  if (text.length <= max) return text;
  if (focus < max - 6) return `${text.slice(0, max - 1)}…`;
  const start = Math.min(focus - 8, text.length - max + 1);
  const body = text.slice(start + 1, start + max - 1);
  return `…${body}${start + max - 1 < text.length ? "…" : ""}`;
}

/** Index of the first character where two lines differ. */
function divergence(a: string, b: string): number {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i;
}

/** Fits the lines of a change to a width, each cropped around what changed in it. */
export function cropChange(lines: DiffLine[], max: number): DiffLine[] {
  return lines.map((line, index) => {
    const partner = line.op === "+" ? lines.slice(0, index).findLast((other) => other.op === "-") : lines.slice(index).find((other) => other.op === "+");
    const focus = line.op === " " || !partner ? 0 : divergence(line.text, partner.text);
    return { op: line.op, text: cropLine(line.text, focus, max) };
  });
}

/** When a step plays, in seconds. */
export interface Slot {
  start: number;
  end: number;
}

/** Seconds that a cold open takes unless the storyboard says otherwise: whole frames at the usual rates. */
export const OPEN_SECONDS = 1.3;

/** Seconds before the first step, which is how long the cold open takes, if there is one. */
export const leadOf = ({ open }: Pick<Storyboard, "open">): number => open?.seconds ?? 0;

/** The step that a cold open shows. Steps can be deleted by hand, so this falls back on the last one. */
export const openedStep = ({ steps, open }: Pick<Storyboard, "steps" | "open">): Step => steps.find(({ id }) => id === open?.step) ?? (steps.at(-1) as Step);

/**
 * Lays the steps out in time.
 *
 * Each agent does one thing after another, and agents work side by side:
 * a step starts as soon as its own agent is free, but never before the step
 * listed above it has started. Commits and the ending wait for everyone, and
 * an edit waits while two others show their code, since nobody can read three.
 * A storyboard can also have its agents take turns, and then nothing overlaps.
 *
 * A cold open comes before all of that and moves every step back.
 *
 * This module is the part of the package that runs in the rendered page: it
 * has no validation, and so no dependencies.
 */
export function schedule(board: Storyboard): Slot[] {
  const free = new Map<string, number>();
  const reading: number[] = [];
  let previous = leadOf(board);
  let latest = previous;
  return board.steps.map((step) => {
    const waits = board.inTurn || step.action === "commit" || step.action === "end" || step.action === "prompt";
    const code = step.action === "edit" && step.data.lines.length > 0;
    const turn = code ? (reading.sort((a, b) => b - a)[1] ?? 0) : 0;
    const start = waits ? latest : Math.max(previous, free.get(step.agent) ?? latest, turn);
    const end = start + step.seconds;
    if (code) reading.push(end);
    free.set(step.agent, end);
    if (step.action === "spawn") for (const agent of step.data.agents) free.set(agent.id, end);
    previous = start;
    latest = Math.max(latest, end);
    return { start, end };
  });
}

/** Total running time in seconds. */
export const duration = (board: Storyboard): number =>
  Math.round(Math.max(...schedule(board).map((slot) => slot.end)) * 1000) / 1000;

/** A number from a text (FNV-1a), the same everywhere. */
function hash(text: string): number {
  let mix = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) mix = Math.imul(mix ^ text.charCodeAt(index), 0x01000193) >>> 0;
  return mix;
}

/**
 * The number for each step that seeds every random choice about it. It comes
 * from the step's id and not from its place, so that the other steps keep
 * theirs when one is deleted or moved. The steps of a new storyboard are
 * called `s1`, `s2`, and so on, and get the numbers of their places, from 0.
 * Steps that were copied by hand can share an id, but not a number.
 */
export function seedsOf(steps: Pick<Step, "id">[]): number[] {
  const seen = new Map<string, number>();
  return steps.map(({ id }) => {
    const repeats = seen.get(id) ?? 0;
    seen.set(id, repeats + 1);
    if (repeats > 0) return hash(`${id}#${repeats}`);
    const number = /^s(\d+)$/.exec(id)?.[1];
    return number === undefined ? hash(id) : Number(number) - 1;
  });
}
