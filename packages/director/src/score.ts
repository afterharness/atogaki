import type { Session, Tier } from "@atogaki/schema";
import { isNoise } from "./noise.js";
import { findStruggles } from "./struggle.js";

/** The raw measurements behind a score; null when a harness cannot supply one. */
export interface Signals {
  failuresFixed: number | null;
  filesChanged: number;
  linesChanged: number | null;
  toolCalls: number;
  activeMinutes: number | null;
  subagents: number | null;
}

/** Points each signal can earn, and the value that earns them all. */
const WEIGHTS: Record<keyof Signals, { max: number; full: number }> = {
  failuresFixed: { max: 25, full: 6 },
  filesChanged: { max: 20, full: 40 },
  linesChanged: { max: 15, full: 2000 },
  toolCalls: { max: 15, full: 200 },
  activeMinutes: { max: 15, full: 60 },
  subagents: { max: 10, full: 6 },
};

/** Gaps longer than this count as the person being away. */
const IDLE_MS = 5 * 60_000;

/** Measures a session. Noise files count for nothing. */
export function measure(session: Session): Signals {
  const { events, header } = session;
  const edits = events.filter((event) => event.kind === "edit" && event.ok !== false && !isNoise(event.path));
  const files = new Set(edits.map((event) => (event.kind === "edit" ? event.path : "")));
  const lines = edits.reduce((sum, event) => sum + (event.kind === "edit" ? event.added + event.removed : 0), 0);
  const fixed = findStruggles(events)
    .filter((struggle) => struggle.pass)
    .reduce((sum, struggle) => sum + struggle.failures.length, 0);
  let active = 0;
  let end: number | null = null;
  for (const event of events) {
    if (event.t === null) continue;
    if (end !== null) active += Math.min(Math.max(0, event.t - end), IDLE_MS);
    const finish: number = event.t + Math.min(event.ms ?? 0, IDLE_MS);
    if (end !== null && finish > Math.max(end, event.t)) active += finish - Math.max(end, event.t);
    end = Math.max(end ?? 0, finish);
  }
  const judged = events.some((event) => event.kind === "shell" && event.ok !== undefined);
  const talk = new Set(["prompt", "say", "think", "plan", "gate"]);
  return {
    failuresFixed: judged || header.fidelity.output ? fixed : null,
    filesChanged: files.size,
    linesChanged: header.fidelity.hunks || lines > 0 ? lines : null,
    toolCalls: events.filter((event) => !talk.has(event.kind)).length,
    activeMinutes: header.fidelity.time ? active / 60_000 : null,
    subagents: header.fidelity.agents
      ? events.filter((event) => event.kind === "agent" && event.op === "spawned").length
      : null,
  };
}

/**
 * Scores difficulty from 0 to 100.
 *
 * Each signal grows on a log curve up to its cap, so bulk alone cannot reach
 * the top. Signals the harness cannot supply are left out and the rest are
 * rescaled, rather than punishing a session for its harness.
 */
export function score(signals: Signals): number {
  let points = 0;
  let possible = 0;
  for (const [name, { max, full }] of Object.entries(WEIGHTS)) {
    const value = signals[name as keyof Signals];
    if (value === null) continue;
    possible += max;
    points += max * Math.min(1, Math.log(1 + value) / Math.log(1 + full));
  }
  return Math.round((points / possible) * 100);
}

/** Maps a score to the amount of video it earns. */
export function tierOf(value: number): Tier {
  if (value < 25) return "spark";
  if (value < 50) return "build";
  return value < 75 ? "saga" : "epic";
}
