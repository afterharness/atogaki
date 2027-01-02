import type { Cut, Deed, FileChange, Phase, Session, SessionEvent, Step, Storyboard, Tier } from "@atogaki/schema";
import { duration, OPEN_SECONDS } from "@atogaki/schema/browser";
import { creditModels } from "./credit.js";
import type { Slice } from "./slice.js";
import { CROWD, fileChanges, gather, type Material, type Moment } from "./moments.js";
import { paceByAct } from "./pace.js";
import type { Act } from "./phases.js";
import { CHECKS, covers, scopeOf } from "./scope.js";
import { measure, score, tierOf } from "./score.js";
import { TEST_FILE } from "./struggle.js";
import { NO_OPEN, withOpen } from "./open.js";
import { clip, hash, shortenPrompt } from "./text.js";

/** Seconds of video each tier earns, from its easiest session to its hardest. */
export const TIERS: Record<Tier, [low: number, high: number]> = {
  spark: [11, 16],
  build: [18, 28],
  saga: [28, 42],
  epic: [40, 56],
};

const FLOOR: Record<Tier, number> = { spark: 0, build: 25, saga: 50, epic: 75 };

/** Longest a film can get, whatever the options. */
export const LONGEST = 60;

/** Seconds for the ending: the camera pulls back and holds. */
const ENDING = 2.6;

/** Most files in one film. Beyond this they are too small to tell apart. */
const FILES = 72;

/** Most files of the repo that only stand by in a film about one commit. */
const SCENERY = 44;

/** Most files that change in the background of one step, in most films and in one about a crowd. */
const ALSO = 8;
const ALSO_IN_CROWD = 4;

/** Seconds that a line in the overview of all subagents needs to be read, and how long it stays when there are many. */
const GLANCE = 0.6;
const GLANCE_IN_CROWD = 2;

/** What a step is worth more when it stays with the subagent that the film is showing already. */
const STAY = 10;

/** Weight of an act in which a check passes at last. Any other act needs 900 events or changed lines to matter as much. */
const TURN = 30;

/** Share of the time in which the most important acts get a step each, before all moments compete for the rest. */
const COVERAGE = 0.5;

/** What a step is worth more when it is the first one from its act. Not for prompts: what an act shows is the work. */
const FRESH = 12;

/** Share of the steps each kind of action should get when a session has plenty of all. */
const MIX: Record<Moment["action"], number> = { edit: 0.36, read: 0.2, run: 0.2, commit: 0.09, search: 0.07, web: 0.04, prompt: 0.05, spawn: 0.05 };

export interface DirectOptions {
  cut?: Cut;
  pack?: string;
  /** More packs whose animations may play. */
  with?: string[];
  /** Which animations may play; see the storyboard format. */
  animations?: string[];
  /** Overrides the session's own title. */
  title?: string;
  /** The commit this film is about. Its subject is shown where a prompt would be. */
  commit?: { sha: string; subject: string };
  seed?: number;
  /** The cold open: "any", the id of an opening, or "none", which is the same as leaving it out. */
  open?: string;
  /** The storyboard will be made abstract, so edits need no time for reading code. */
  abstract?: boolean;
}

/** The prompt that set the work off: the first real request before the first edit. */
function findPrompt(events: SessionEvent[]): string | undefined {
  const firstEdit = events.findIndex((event) => event.kind === "edit");
  const prompts = events.flatMap((event, at) => (event.kind === "prompt" && event.agent === "main" ? [{ text: event.text, at }] : []));
  const before = prompts.filter((item) => firstEdit < 0 || item.at < firstEdit);
  const real = (item: { text: string }) => item.text.trim().split(/\s+/).length >= 4;
  return (before.find(real) ?? prompts.find(real) ?? prompts[0])?.text;
}

/** Seconds that moments take to play, in which subagents work side by side unless they take turns. */
function playing(moments: Moment[], inTurn: boolean): number {
  if (moments.length === 0) return 0;
  return duration({ steps: [...moments].sort((a, b) => a.at - b.at), inTurn } as unknown as Storyboard);
}

/** Whether a session has so many subagents that showing them side by side would be a blur. */
const isCrowd = (moments: Moment[]): boolean => moments.reduce((sum, moment) => sum + (moment.action === "spawn" ? moment.data.agents.length : 0), 0) >= CROWD;

/** How often each of some things was seen. */
class Tally<K> {
  private readonly counts = new Map<K, number>();

  constructor(seen: K[] = []) {
    for (const key of seen) this.add(key);
  }

  of(key: K): number {
    return this.counts.get(key) ?? 0;
  }

  add(key: K, times = 1): void {
    this.counts.set(key, this.of(key) + times);
  }
}

/**
 * How much of a film an act deserves. Exploring counts by its events and a
 * change by its lines, but only with their square root, so that neither a long
 * search nor a large rewrite crowds out a short fix.
 */
const weigh = (act: Act): number => (act.turned ? TURN : Math.sqrt(Math.max(1, act.phase === "change" ? act.lines : act.size)));

/**
 * Chooses moments by rank until the time is used up, and returns them in the
 * order they happened.
 *
 * The turning point comes first. Then the most important acts get a moment
 * each, for up to half of the time. Then all moments compete for what is left,
 * and those of acts that are still missing have an edge. A kind of action, a
 * file, an act, or a part of an act that already has a large share is worth
 * less, so the film shows the whole session and not only its busiest hour.
 * Work by a subagent needs the moment it was started, and is worth less the
 * further that agent is ahead of the others in its team.
 *
 * @param inTurn whether the film shows one step at a time, as one about a
 * crowd does. Then it also prefers to stay with a subagent for a few steps,
 * over going back and forth. The acts of so many agents overlap, so the whole
 * session counts as one.
 */
export function choose(moments: Moment[], acts: Act[], seconds: number, inTurn = false): Moment[] {
  const chosen: Moment[] = [];
  const pool = new Set(moments);
  const last = moments.at(-1)?.at ?? 0;
  const actOf = (moment: Moment) => (inTurn ? 0 : moment.act);
  /** The tenth of its act that a moment is in, numbered through all acts. */
  const stretch = (moment: Moment) => {
    const { from, to } = (inTurn ? undefined : acts[moment.act]) ?? { from: 0, to: last };
    return actOf(moment) * 10 + Math.floor(((moment.at - from) / (to - from + 1)) * 10);
  };
  const byAct = new Map<number, Moment[]>();
  for (const moment of moments) {
    if (moment.action === "prompt" && !inTurn) continue;
    const own = byAct.get(actOf(moment)) ?? [];
    own.push(moment);
    byAct.set(actOf(moment), own);
  }
  // Acts with nothing to show leave their share to the others.
  const weights = new Map([...byAct.keys()].map((index) => [index, inTurn ? 1 : weigh(acts[index] as Act)]));
  const allWeight = [...weights.values()].reduce((sum, weight) => sum + weight, 0);
  const path = (moment: Moment) => (moment.action === "edit" ? moment.data.path : "");
  const started = new Set(["main"]);
  // Kinds that the session does not have leave their share to the others.
  const total = [...new Set(moments.map((moment) => moment.action))].reduce((sum, action) => sum + MIX[action], 0);
  // What was chosen so far, counted as it grows: a long session has far too many moments to count again for each.
  const actions = new Tally<Moment["action"]>();
  const shares = new Tally<number>();
  const stretches = new Tally<number>();
  const paths = new Tally<string>();
  const agents = new Tally<string>();
  const waiting = new Tally<string>(moments.map((moment) => moment.agent));
  let left = seconds;
  /** Adds the best of some moments, none of them chosen yet, that fit into the given time. Returns whether there was one. */
  const take = (from: Iterable<Moment>, room: number): boolean => {
    const behind = Math.min(...[...started].filter((agent) => agent !== "main" && waiting.of(agent) > 0).map((agent) => agents.of(agent)));
    const worth = (moment: Moment) => {
      // In a crowd that starts one by one, each start is needed before its work can be shown.
      const over = inTurn && moment.action === "spawn" ? 0 : actions.of(moment.action) + 1 - (MIX[moment.action] / total) * Math.max(12, chosen.length + 1);
      const act = actOf(moment);
      const inAct = shares.of(act);
      const near = Math.max(0, inAct - ((weights.get(act) ?? 0) / allWeight) * chosen.length) + Math.max(0, stretches.of(stretch(moment)) - inAct / 10);
      const fresh = !inTurn && inAct === 0 && moment.action !== "prompt" ? FRESH : 0;
      const again = path(moment) ? paths.of(path(moment)) : 0;
      const ahead = moment.agent === "main" || behind === Infinity ? 0 : agents.of(moment.agent) - behind;
      const before = inTurn || moment.action === "run" ? chosen.reduce<Moment | undefined>((last, other) => (other.at < moment.at && other.at > (last?.at ?? -1) ? other : last), undefined) : undefined;
      const after = inTurn ? chosen.reduce<Moment | undefined>((next, other) => (other.at > moment.at && other.at < (next?.at ?? Infinity) ? other : next), undefined) : undefined;
      // Whoever was not seen yet is as welcome as the one on screen.
      const stays = agents.of(moment.agent) === 0 || before?.agent === moment.agent || after?.agent === moment.agent;
      const company = !inTurn || moment.agent === "main" ? 0 : stays ? STAY : before && before.agent === after?.agent && before.agent !== "main" ? -STAY : 0;
      // The same result twice in a row says nothing new; the opposite one is what the story is about.
      const streak = moment.action === "run" && before?.action === "run" ? (before.data.ok === moment.data.ok ? -25 : 12) : 0;
      return moment.rank - Math.max(0, over) * 14 - near * 4 - again * 6 - ahead * 8 + streak + company + fresh;
    };
    let best: Moment | undefined;
    let most = -Infinity;
    for (const moment of from) {
      if (!started.has(moment.agent) || moment.seconds > room + 0.4) continue;
      const value = worth(moment);
      if (best && value <= most) continue;
      [best, most] = [moment, value];
    }
    if (!best || best.rank < 6) return false;
    chosen.push(best);
    pool.delete(best);
    actions.add(best.action);
    if (best.action !== "prompt" || inTurn) {
      shares.add(actOf(best));
      stretches.add(stretch(best));
    }
    paths.add(path(best));
    agents.add(best.agent);
    waiting.add(best.agent, -1);
    if (best.action === "spawn") for (const agent of best.data.agents) started.add(agent.id);
    left = seconds - playing(chosen, inTurn);
    return true;
  };
  if (!inTurn) {
    take(moments.filter((moment) => moment.spotlight), left);
    const top = new Map([...byAct].map(([index, own]) => [index, own.reduce((most, { rank }) => Math.max(most, rank), 0)]));
    for (const [index] of [...weights].sort((a, b) => b[1] - a[1] || (top.get(b[0]) ?? 0) - (top.get(a[0]) ?? 0))) {
      const room = left - seconds * (1 - COVERAGE);
      if (room <= 0.4) break;
      if (shares.of(index) === 0) take(byAct.get(index) ?? [], room);
    }
  }
  while (pool.size > 0 && left > 0.4 && take(pool, left));
  return chosen.sort((a, b) => a.at - b.at);
}

/** Checks of one kind that follow each other with no edit on screen between them. */
function repeats(chosen: Moment[]): [Moment & { action: "run" }, Moment & { action: "run" }][] {
  const last = new Map<string, Moment & { action: "run" }>();
  return chosen.flatMap((moment) => {
    if (moment.action === "edit") last.clear();
    if (moment.action !== "run" || !CHECKS.has(moment.data.class)) return [];
    const before = last.get(moment.data.class);
    last.set(moment.data.class, moment);
    return before ? [[before, moment] as [Moment & { action: "run" }, Moment & { action: "run" }]] : [];
  });
}

/**
 * Makes sure that something happens between two runs of the same check.
 *
 * When a failure turns into a pass, the edit that did it comes along, and
 * less important steps make room for it. If the session has no such edit, or
 * the result stays the same, only the later run is shown: running a command
 * again and getting another answer by luck is not what happened. A failure
 * whose later pass is not in the film goes too, as it would seem to last. A
 * pass that looked at less than what failed does not count as that.
 *
 * @param finished whether the film ends well, as one about a commit does.
 * Then a failure that never passes in it would contradict the ending.
 * @param inTurn whether the film shows one step at a time.
 */
export function explain(moments: Moment[], chosen: Moment[], seconds: number, finished = false, inTurn = false): Moment[] {
  // A failure that the session got past, but the film would not, is left out.
  const ends = (item: Moment) => {
    if (item.action !== "run" || item.data.ok || !CHECKS.has(item.data.class)) return true;
    const passes = ({ at, check }: Moment) => at > item.at && check?.ok === true && check.class === item.data.class && item.check !== undefined && covers(scopeOf(check), scopeOf(item.check));
    return chosen.some(passes) || (!finished && !moments.some(passes));
  };
  let list = chosen.filter(ends);
  const most = Math.max(seconds, playing(chosen, inTurn));
  for (let pair = repeats(list)[0]; pair; pair = repeats(list)[0]) {
    const [before, after] = pair;
    const worth = (moment: Moment & { action: "edit" }) => (moment.fix ? 200 : 0) + (TEST_FILE.test(moment.data.path) ? 0 : 50) + (moment.data.removed > 0 ? 25 : 0) + moment.rank;
    const between = before.data.ok || !after.data.ok ? [] : moments.filter((item): item is Moment & { action: "edit" } => item.action === "edit" && item.agent === after.agent && item.data.lines.length > 0 && item.at > before.at && item.at < after.at);
    const cause = between.length > 0 ? between.reduce((top, item) => (worth(item) > worth(top) ? item : top)) : undefined;
    list = cause ? [...list, cause].sort((a, b) => a.at - b.at) : list.filter((item) => item !== before);
  }
  while (playing(list, inTurn) > most + 0.4) {
    // Every kind of action keeps a place, so that the film does not end up as edits only.
    const many = (item: Moment) => list.filter((other) => other.action === item.action).length > 2;
    const spare = list.filter((item) => !item.spotlight && item.action !== "spawn" && item.action !== "run" && many(item) && repeats(list.filter((other) => other !== item)).length === 0);
    if (spare.length === 0) break;
    const least = spare.reduce((low, item) => (item.rank < low.rank ? item : low));
    list = list.filter((item) => item !== least);
  }
  return list;
}

/**
 * Hands the edits that were not chosen to the chosen steps after them, so
 * the scene still ends up with everything the session built.
 * @param most files that may change in one step.
 */
function background(moments: Moment[], chosen: Moment[], files: FileChange[], most: number): FileChange[][] {
  const picked = new Set(chosen);
  const shown = new Set(chosen.flatMap((item) => ("paths" in item.data ? item.data.paths : item.action === "edit" ? [item.data.path] : [])));
  const extra = files.map((file) => file.path).filter((path) => !shown.has(path)).slice(0, Math.max(0, FILES - shown.size));
  const wanted = new Set([...shown, ...extra]);
  const waiting: FileChange[] = [];
  const queue = [...moments];
  const take = (until: number, room: number): FileChange[] => {
    while (queue[0] && queue[0].at < until) {
      const moment = queue.shift() as Moment;
      if (moment.action !== "edit" || picked.has(moment) || !wanted.has(moment.data.path)) continue;
      const { path, added, removed, created } = moment.data;
      waiting.push({ path, added, removed, ...(created ? { created } : {}) });
    }
    const merged = fileChanges(waiting.splice(0));
    waiting.push(...merged.slice(room));
    return merged.slice(0, room);
  };
  // A prompt has the frame to itself.
  return [...chosen.map((item) => (item.action === "prompt" ? [] : take(item.at, most))), take(Infinity, 24)];
}

/** What a moment looks like in the overview of all subagents. */
function deedOf(moment: Moment): Omit<Deed, "agent"> | undefined {
  const { action, data } = moment;
  switch (action) {
    case "read":
      return { action, text: data.paths.at(-1) as string };
    case "search":
      return { action, text: data.query };
    case "edit":
      return { action, text: data.path, added: data.added, removed: data.removed };
    case "run":
      return { action, text: data.command, ok: data.ok };
    case "web":
      return { action, text: data.host };
    case "commit":
      return { action, text: data.subject };
    default:
      return undefined;
  }
}

/**
 * What the subagents in the film did besides the chosen steps, handed to the
 * chosen steps after it, so an overview can show all of them at work while
 * the film follows one. The last step takes whatever is left, since the
 * ending comes after all work.
 *
 * Each agent gets as many deeds in a step as can be read in its time. The
 * ones that matter most stay, and the lines of the others are added to them.
 *
 * @param inTurn whether the film shows one step at a time. Then the overview
 * keeps calm too: a line stays for a while, also over several short steps,
 * and the lines do not all change at once.
 */
export function meanwhile(moments: Moment[], chosen: Moment[], inTurn = false): Deed[][] {
  const picked = new Set(chosen);
  const crew = new Set(chosen.flatMap((item) => (item.action === "spawn" ? item.data.agents.map(({ id }) => id) : [])));
  /** Seconds that each line has stayed as it is, and what its agent did that is not shown yet. */
  const since = new Map([...crew].map((id, index) => [id, (GLANCE_IN_CROWD * (index + 1)) / crew.size]));
  const held = new Map<string, Moment[]>();
  const queue = moments.filter((moment) => crew.has(moment.agent) && !picked.has(moment) && deedOf(moment) !== undefined).sort((a, b) => a.at - b.at);
  const last = chosen.findLastIndex((item) => item.action !== "prompt");
  return chosen.map((item, index) => {
    // A prompt has the frame to itself.
    if (item.action === "prompt") return [];
    const until = index === last ? Infinity : item.at;
    const rest = queue.findIndex((moment) => moment.at >= until);
    const taken = queue.splice(0, rest < 0 ? queue.length : rest);
    /** How many deeds an agent's line can show in this step. */
    const roomFor = (id: string, some: boolean): number => {
      if (!inTurn) return Math.min(8, Math.max(1, Math.floor(item.seconds / GLANCE)));
      // The line of the agent that the film is showing says what the film shows.
      const shown = item.agent === id;
      const waited = since.get(id) ?? 0;
      const due = index === last || (!shown && waited >= GLANCE_IN_CROWD);
      const room = some && due ? Math.max(1, Math.floor(item.seconds / GLANCE_IN_CROWD)) : 0;
      since.set(id, shown ? 0 : room > 0 ? item.seconds / room : waited + item.seconds);
      return room;
    };
    const kept = [...crew].flatMap((id) => {
      const own = [...(held.get(id) ?? []), ...taken.filter((moment) => moment.agent === id)];
      const room = roomFor(id, own.length > 0);
      held.set(id, room > 0 ? [] : own);
      if (room === 0) return [];
      const best = new Set([...own].sort((a, b) => b.rank - a.rank).slice(0, room));
      let [added, removed] = [0, 0];
      const deeds: { at: number; deed: Deed }[] = [];
      for (const moment of own) {
        const { added: more = 0, removed: less = 0, ...deed } = deedOf(moment) as Omit<Deed, "agent">;
        [added, removed] = [added + more, removed + less];
        if (best.has(moment)) {
          deeds.push({ at: moment.at, deed: { agent: moment.agent, ...deed, added, removed } });
          [added, removed] = [0, 0];
        }
      }
      const closing = deeds.at(-1)?.deed;
      if (closing) Object.assign(closing, { added: (closing.added ?? 0) + added, removed: (closing.removed ?? 0) + removed });
      return deeds;
    });
    return kept.sort((a, b) => a.at - b.at).slice(0, 48).map(({ deed: { added, removed, ...deed } }) => ({ ...deed, ...(added ? { added } : {}), ...(removed ? { removed } : {}) }));
  });
}

/** Seconds of each chosen step, with more time for the turning point if the film has one. */
function pace(chosen: Moment[], { acts, turning }: Material): number[] {
  if (!turning || !chosen.some((item) => item.spotlight)) return chosen.map((item) => item.seconds);
  const isTurning = (item: Moment) => item.agent === turning.agent && item.at >= turning.from && item.at <= turning.to;
  // Steps of other agents may play at the same time, so theirs is no time to hand over.
  const isExploring = (item: Moment) => item.agent === turning.agent && acts[item.act]?.phase === "explore";
  return paceByAct(chosen, isTurning, isExploring);
}

/** Strips a commit prefix like `feat(api):`, spaces out a slug (`fix-v0-2` is "Fix v0.2"), and capitalizes. */
export function plainTitle(title: string): string {
  const text = title.replace(/^\w+(\([^)]*\))?!?:\s*/, "").trim();
  const bare = text.includes(" ") ? text : text.replace(/\bv(\d+)-(\d+)\b/g, "v$1.$2").replace(/[-_]+/g, " ");
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/** What a film is called that someone gave this name. */
export const titleOf = (name: string): string => clip(plainTitle(name) || "Session", 60);

function target(value: number, tier: Tier, cut: Cut): number {
  const [low, high] = TIERS[tier];
  const standard = low + (high - low) * Math.min(1, (value - FLOOR[tier]) / 25);
  return { teaser: Math.min(12, standard), standard, deep: Math.min(LONGEST - 4, high * 1.4) }[cut];
}

const tidy = (seconds: number) => Math.round(seconds * 100) / 100;

function ending({ files, ok }: Material, commit: boolean): Extract<Step, { action: "end" }>["data"] {
  return {
    // A commit is its author saying the work is finished.
    ok: ok || commit,
    files: files.length,
    added: files.reduce((sum, file) => sum + file.added, 0),
    removed: files.reduce((sum, file) => sum + file.removed, 0),
  };
}

/**
 * The phase of a step: that of the act it is in. A request is what sets a phase
 * off, and not a part of one. Starting subagents says nothing by itself either,
 * and would pass for a part of whatever is around it, such as a commit. What
 * they begin with is what they were started for. Without a trace of that, the
 * film goes on with the phase it is in.
 */
function phaseAt(moment: Moment, acts: Act[]): Phase | undefined {
  if (moment.action === "prompt") return undefined;
  if (moment.action !== "spawn") return acts[moment.act]?.phase;
  const started = new Set(moment.data.agents.map(({ id }) => id));
  return acts.find(({ agent, size }) => started.has(agent) && size > 0)?.phase;
}

/**
 * Turns a session into a storyboard: the prompt, what the agent did about
 * it in the order it did it, and a last look at the result.
 *
 * Works without a model and is deterministic, so the same session always
 * gives the same cut. It adds no words of its own.
 *
 * @throws when the session has nothing to show.
 */
export function direct(session: Session & Partial<Pick<Slice, "repo">>, options: DirectOptions = {}): Storyboard {
  const material = gather(session, options.abstract);
  const work = material.moments.filter((moment) => moment.action !== "prompt");
  if (work.length === 0) throw new Error("this session has nothing to show: no reads, edits, or commands");
  const value = score(measure(session));
  const tier = tierOf(value);
  const cut = options.cut ?? "standard";

  const { commit } = options;
  const text = commit?.subject ?? shortenPrompt(findPrompt(material.events) ?? "");
  const words = text.split(/\s+/).length;
  const opening = text ? tidy(commit ? 2 : Math.min(5, 1.6 + words * 0.11)) : 0;
  const rest = material.moments.filter((moment) => moment.action !== "prompt" || (!commit && moment.data.text !== text));
  const room = target(value, tier, cut) - opening - ENDING - (options.open && options.open !== NO_OPEN ? OPEN_SECONDS : 0);
  const inTurn = isCrowd(rest);
  const chosen = explain(rest, choose(rest, material.acts, room, inTurn), room, commit !== undefined, inTurn);
  const also = background(material.moments, chosen, material.files, inTurn ? ALSO_IN_CROWD : ALSO);
  const crew = meanwhile(material.moments, chosen, inTurn);
  const lengths = inTurn ? chosen.map((item) => item.seconds) : pace(chosen, material);

  const drafts: Omit<Step, "id">[] = [
    ...(text ? [{ action: "prompt", agent: "main", seconds: opening, data: { text, ...(commit ? { commit: commit.sha } : {}) } } as Omit<Step, "id">] : []),
    ...chosen.map((moment, index) => {
      const { action, data, agent, from, spotlight } = moment;
      const phase = phaseAt(moment, material.acts);
      const others = also[index] ?? [];
      const deeds = crew[index] ?? [];
      return { action, agent, seconds: tidy(lengths[index] as number), data, ...(spotlight ? { spotlight } : {}), ...(phase ? { phase } : {}), ...(others.length ? { also: others } : {}), ...(deeds.length ? { meanwhile: deeds } : {}), from: from.slice(0, 20) } as Omit<Step, "id">;
    }),
    { action: "end", agent: "main", seconds: ENDING, data: ending(material, commit !== undefined), ...(also.at(-1)?.length ? { also: also.at(-1) } : {}) } as Omit<Step, "id">,
  ];
  const shown = new Set(drafts.flatMap((step) => [...(step.action === "edit" ? [(step.data as FileChange).path] : []), ...(step.also ?? []).map((file) => file.path)]));
  // Files that the steps change always come along, so that they start at their real size.
  const repo = (session.repo ?? []).filter((file, index) => shown.has(file.path) || index < SCENERY);
  const models = creditModels(session.events, session.header.model);
  const title = titleOf(options.title ?? commit?.subject ?? session.header.title ?? text);
  const board: Storyboard = {
    v: 2,
    title,
    source: {
      harness: session.header.harness,
      ...(models.length ? { models } : {}),
      ...(session.header.session ? { session: session.header.session } : {}),
      ...(commit ? { commit: commit.sha } : {}),
    },
    mode: "public",
    score: value,
    tier,
    cut,
    seed: options.seed ?? hash(`${session.header.session ?? ""}${title}`) % 100000,
    pack: options.pack ?? "core",
    ...(options.with?.length ? { with: options.with } : {}),
    ...(options.animations?.length ? { animations: options.animations } : {}),
    ...(repo.length ? { repo } : {}),
    ...(inTurn ? { inTurn } : {}),
    steps: drafts.map((draft, index) => ({ id: `s${index + 1}`, ...draft }) as Step),
  };
  return options.open ? withOpen(board, options.open) : board;
}
