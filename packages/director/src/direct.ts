import type { Beat, Cut, Level, Session, SessionEvent, Storyboard, Tier } from "@ekonte/schema";
import { captionFor, fileLabels, opening, type Facts } from "./captions.js";
import { gather, type Candidate, type Material } from "./candidates.js";
import { measure, score, tierOf, type Signals } from "./score.js";
import { clip, hash, keywords, shortenPrompt } from "./text.js";

/** What each tier buys: seconds, beats, and the richest scene allowed. */
export const TIERS: Record<Tier, { seconds: [number, number]; beats: [number, number]; level: Level }> = {
  spark: { seconds: [15, 20], beats: [4, 5], level: "quiet" },
  build: { seconds: [20, 35], beats: [5, 7], level: "standard" },
  saga: { seconds: [35, 50], beats: [7, 9], level: "rich" },
  epic: { seconds: [45, 60], beats: [9, 12], level: "rich" },
};

const FLOOR: Record<Tier, number> = { spark: 0, build: 25, saga: 50, epic: 75 };

/** Cuts land on this grid: one beat at 120 bpm. */
export const TEMPO = 0.5;

/** Ideal and longest screen time per action, in seconds. */
const PACE: Record<Beat["action"], [ideal: number, max: number]> = {
  open: [2.5, 3.5],
  prompt: [3.5, 6],
  read: [3, 5],
  search: [2.5, 4],
  edit: [4, 7],
  shell: [3, 5.5],
  net: [2, 3],
  agents: [4, 7],
  payoff: [4, 5.5],
};

export interface DirectOptions {
  cut?: Cut;
  pack?: string;
  /** Overrides the session's own title. */
  title?: string;
  /** Used as the ask when the session has no prompt, as in a commit slice. */
  ask?: string;
  seed?: number;
  commit?: string;
}

/** The prompt that set the work off: the first real request before the first edit. */
function findPrompt(events: SessionEvent[]): string | undefined {
  const firstEdit = events.findIndex((event) => event.kind === "edit");
  const prompts = events.flatMap((event, at) => (event.kind === "prompt" ? [{ text: event.text, at }] : []));
  const before = prompts.filter((item) => firstEdit < 0 || item.at < firstEdit);
  const real = (item: { text: string }) => item.text.trim().split(/\s+/).length >= 4;
  return (before.find(real) ?? prompts.find(real) ?? prompts[0])?.text;
}

/**
 * Chooses candidates greedily by rank. Each further beat of an action already
 * chosen costs points, so a reel does not become five edits in a row. A fix
 * is only chosen after the failure that makes sense of it.
 */
export function choose(candidates: Candidate[], room: number): Candidate[] {
  const chosen: Candidate[] = [];
  const pool = [...candidates];
  while (chosen.length < room && pool.length > 0) {
    const worth = (item: Candidate) => {
      if (item.role) return item.rank;
      return item.rank - 9 * chosen.filter((other) => other.action === item.action && !other.role).length;
    };
    const eligible = pool.filter(
      (item) => item.role === undefined || item.role === "failure" || chosen.some((other) => other.role === "failure"),
    );
    const best = eligible.reduce((top, item) => (worth(item) > worth(top) ? item : top));
    if (worth(best) < 12) break;
    chosen.push(best);
    pool.splice(pool.indexOf(best), 1);
  }
  return chosen.sort((a, b) => a.at - b.at || b.rank - a.rank);
}

/** Seconds a viewer needs to read a caption, with a little air. */
const readingTime = (text: string) => 0.7 + 0.32 * text.split(/\s+/).length;

/**
 * Gives each beat screen time that adds up to the target, snapped to the
 * tempo grid. Beats never go below reading time or above their maximum, so a
 * session with little to show gets a shorter reel instead of a slow one.
 */
export function pace(beats: Beat[], target: number): void {
  const snap = (value: number) => Math.round(value / TEMPO) * TEMPO;
  const limits = beats.map((beat) => {
    const [ideal, max] = PACE[beat.action];
    const boost = beat.spotlight ? 1.4 : 1;
    const text = beat.action === "prompt" ? beat.data.text.split(/\s+/).length * 0.2 + 1.2 : 0;
    const min = Math.ceil(Math.max(1.5, readingTime(beat.caption.text), text) / TEMPO) * TEMPO;
    return { min, ideal: ideal * boost, max: Math.max(min, snap(max * boost)) };
  });
  const sum = limits.reduce((total, limit) => total + limit.ideal, 0);
  for (const [index, beat] of beats.entries()) {
    const { min, ideal, max } = limits[index] as (typeof limits)[number];
    beat.seconds = Math.min(max, Math.max(min, snap((ideal * target) / sum)));
  }
  const total = () => beats.reduce((all, beat) => all + beat.seconds, 0);
  for (let guard = 0; guard < 400 && Math.abs(total() - snap(target)) >= TEMPO; guard++) {
    const grow = total() < target;
    const slack = beats
      .map((beat, index) => {
        const { min, max } = limits[index] as (typeof limits)[number];
        return { beat, room: grow ? max - beat.seconds : beat.seconds - min };
      })
      .filter((item) => item.room >= TEMPO)
      .sort((a, b) => b.room - a.room)[0];
    if (!slack) break;
    slack.beat.seconds += grow ? TEMPO : -TEMPO;
  }
}

const LEVELS: Level[] = ["quiet", "standard", "rich"];

/** Picks the beat that plays bigger: the fix, then the failure, then the top edit. */
function spotlight(beats: Beat[], chosen: Candidate[]): Beat | undefined {
  const middle = beats.slice(2, -1);
  const byRole = (role: Candidate["role"]) => middle[chosen.findIndex((item) => item.role === role)];
  const top = chosen.reduce<number>((best, item, index) => (item.rank > (chosen[best]?.rank ?? -1) ? index : best), 0);
  return byRole("fix") ?? byRole("failure") ?? middle[top];
}

/** Up to four totals for the last card, most telling first. */
function payoffStats(signals: Signals, material: Material) {
  const added = material.files.reduce((sum, file) => sum + file.added, 0);
  const removed = material.files.reduce((sum, file) => sum + file.removed, 0);
  return [
    { label: "files changed", value: material.files.length },
    { label: "lines added", value: added },
    { label: "lines removed", value: removed },
    { label: "failures fixed", value: signals.failuresFixed ?? 0 },
    { label: "agents", value: signals.subagents ?? 0 },
    { label: "minutes", value: Math.round(signals.activeMinutes ?? 0) },
    { label: "tool calls", value: signals.toolCalls },
  ]
    .filter((stat) => stat.value > 0)
    .slice(0, 4)
    .map((stat) => (stat.value === 1 ? { ...stat, label: stat.label.replace(/s\b/, "") } : stat));
}

/** Groups beats whose captions would repeat: passes and failures count apart. */
export const beatKey = (beat: { action: string; data: object }) =>
  beat.action + ("ok" in beat.data ? String(beat.data.ok) : "");

/** Strips a commit prefix like `feat(api):`, spaces out a slug (`fix-v0-2` is "Fix v0.2"), and capitalizes. */
export function plainTitle(title: string): string {
  const text = title.replace(/^\w+(\([^)]*\))?!?:\s*/, "").trim();
  const bare = text.includes(" ") ? text : text.replace(/\bv(\d+)-(\d+)\b/g, "v$1.$2").replace(/[-_]+/g, " ");
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/**
 * Turns a session into a storyboard: merge, drop, rank, then pace.
 *
 * Works without a model and is deterministic, so the same session always
 * gives the same cut.
 *
 * @throws when the session has nothing to show.
 */
export function direct(session: Session, options: DirectOptions = {}): Storyboard {
  const material = gather(session);
  const { events, candidates, struggle, files } = material;
  if (candidates.length === 0) throw new Error("this session has nothing to show: no reads, edits, or commands");
  const signals = measure(session);
  const value = score(signals);
  const tier = tierOf(value);
  const cut = options.cut ?? "standard";
  const plan = TIERS[tier];
  const [fewest, most] = plan.beats;
  const room = { teaser: Math.max(4, fewest - 1), standard: most, deep: most }[cut] - 3;

  const chosen = choose(candidates, room);
  const labels = fileLabels(chosen.flatMap((item) => ("path" in item.data ? [item.data.path] : [])));
  // A commit is its author saying the work is finished.
  const ok = material.ok || options.commit !== undefined;
  const topEdit = chosen.filter((item) => item.action === "edit" && item.role !== "fix").sort((a, b) => b.rank - a.rank)[0];
  if (topEdit) {
    const shown = new Set(chosen.flatMap((item) => ("path" in item.data ? [item.data.path] : [])));
    (topEdit.data as Extract<Beat, { action: "edit" }>["data"]).others = files
      .filter((file) => !shown.has(file.path))
      .slice(0, 12);
  }

  const ask = findPrompt(events) ?? options.ask ?? plainTitle(session.header.title ?? "");
  const text = shortenPrompt(ask) || "Continue";
  const title = clip(plainTitle(options.title ?? session.header.title ?? text), 60);
  const vocabulary = files.map((file) => file.path).join(" ") + events.map((event) => (event.kind === "search" ? event.query : "")).join(" ");
  const stats = payoffStats(signals, material);
  const facts: Facts = {
    tries: Math.max(struggle?.failures.length ?? 0, signals.failuresFixed ?? 0),
    fixed: struggle?.pass !== undefined,
    kind: struggle?.class ?? "",
    agents: signals.subagents ?? 0,
    files: files.length,
    added: files.reduce((sum, file) => sum + file.added, 0),
    removed: files.reduce((sum, file) => sum + file.removed, 0),
    ok,
  };

  const drafts: { action: Beat["action"]; data: Beat["data"]; from?: string[] }[] = [
    { action: "open", data: opening(facts) },
    { action: "prompt", data: { text, keywords: keywords(text, vocabulary) } },
    ...chosen.map(({ action, data, from }) => ({ action, data, from: from.slice(0, 20) })),
    { action: "payoff", data: { ok, stats, files: files.slice(0, 40) } },
  ];
  const seen = new Map<string, number>();
  const beats = drafts.map((draft, index) => {
    const key = beatKey(draft);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    const level = draft.action === "agents" && tier === "saga" ? "standard" : plan.level;
    return {
      id: `b${index + 1}`,
      ...draft,
      seconds: 1,
      level,
      caption: captionFor(draft as Beat, { named: true, nth, title, labels }),
    } as Beat;
  });

  const star = spotlight(beats, chosen);
  if (star) {
    star.spotlight = true;
    star.level = LEVELS[Math.min(2, LEVELS.indexOf(star.level) + 1)] as Level;
  }

  const [low, high] = plan.seconds;
  const within = Math.min(1, (value - FLOOR[tier]) / 25);
  pace(beats, { teaser: Math.max(15, low * 0.7), standard: low + (high - low) * within, deep: high }[cut]);

  return {
    v: 1,
    title,
    source: {
      harness: session.header.harness,
      ...(session.header.session ? { session: session.header.session } : {}),
      ...(options.commit ? { commit: options.commit } : {}),
    },
    mode: "public",
    score: value,
    tier,
    cut,
    seed: options.seed ?? hash(`${session.header.session ?? ""}${title}`) % 100000,
    pack: options.pack ?? "core",
    beats,
  };
}

/** Subjects of the commits made in a shell command, in order. */
function commitSubjects(command: string): string[] {
  if (!/\bgit\b[^\n;&|]*\bcommit\b/.test(command)) return [];
  return [...command.matchAll(/\bcommit\b[^\n;&|]*?\s-\w*m\s*(["'])([\s\S]*?)\1/g)].map((match) => (match[2] ?? "").split("\n")[0]?.trim() ?? "");
}

/** When a commit was made, and those before it, newest first. In milliseconds. */
export interface CommitTime {
  at: number;
  earlier: number[];
}

/**
 * Index of the event that was running at a moment. Writes that came after the
 * command in the same event belong to whatever is done next.
 */
function eventAt(events: SessionEvent[], time: number): number {
  const last = events.findLastIndex((event) => event.t !== null && event.t <= time);
  const command = events.findLastIndex((event, at) => at <= last && event.t === events[last]?.t && event.kind === "shell");
  return command >= 0 ? command : last;
}

/**
 * The events behind a commit, found by the clock: back to the closest earlier
 * commit that leaves some edits in between, since one command can make
 * several commits. Null when the session was not running at the time.
 */
function sliceByTime(session: Session, commit: CommitTime): SessionEvent[] | null {
  const { events, header } = session;
  const started = Date.parse(header.started ?? "");
  const lastEvent = events.findLast((event) => event.t !== null);
  if (!Number.isFinite(started) || !lastEvent) return null;
  // Git keeps whole seconds, so a commit may look up to a second too early.
  const position = (time: number) => eventAt(events, time - started + 999);
  if (commit.at + 999 < started || commit.at > started + (lastEvent.t ?? 0) + (lastEvent.ms ?? 0) + 60_000) return null;
  const to = position(commit.at);
  for (const time of [...commit.earlier, -Infinity]) {
    const part = events.slice(position(time) + 1, to + 1);
    if (part.some((event) => event.kind === "edit")) return part;
  }
  return null;
}

/**
 * Cuts a session down to the work behind one commit: everything after the
 * previous commit, up to and including this one. The prompt is not repeated;
 * the commit's subject stands in for it.
 *
 * @param time when the commit was made. Without it, or in a session without a
 * clock, the commit is looked up by its subject among the session's commands.
 * @throws when the session did not make that commit.
 */
export function sliceCommit(session: Session, subject: string, time?: CommitTime): Session {
  const timed = time && sliceByTime(session, time);
  if (timed) return { header: { ...session.header, title: subject }, events: timed };
  const { events } = session;
  const commits = events.flatMap((event, at) =>
    event.kind === "shell" && event.ok !== false ? commitSubjects(event.command).map((name) => ({ name, at })) : [],
  );
  const index = commits.findLastIndex((commit) => commit.name === subject.trim());
  const commit = commits[index];
  if (!commit) throw new Error(`no commit "${subject}" in this session`);
  const from = commits.slice(0, index).findLast((other) => other.at < commit.at)?.at ?? -1;
  const part = events.slice(from + 1, commit.at + 1);
  return { header: { ...session.header, title: subject }, events: part };
}
