import { keyCommand } from "@ekonte/adapters";
import type { Beat, EventOf, FileChange, Session, SessionEvent } from "@ekonte/schema";
import { dropNoise } from "./noise.js";
import { findStruggles, TEST_FILE, type Struggle } from "./struggle.js";
import { cropLine, excerpt, outputLines } from "./text.js";

/** A possible beat: what it would show, when it happened, and how much it matters. */
export interface Candidate {
  action: Beat["action"];
  data: Beat["data"];
  /** Position of its first event, which decides story order. */
  at: number;
  rank: number;
  from: string[];
  /** Beats that belong to the reel's central struggle. */
  role?: "failure" | "fix" | "pass";
}

type Of<A extends Beat["action"]> = Extract<Beat, { action: A }>["data"];

/** Events that may sit inside a run of looking around without ending it. */
function isAside(event: SessionEvent): boolean {
  if (["say", "think", "plan", "tool", "gate", "net"].includes(event.kind)) return true;
  return event.kind === "shell" && event.ok !== false && ["git", "other", "run", "install"].includes(event.class);
}

/** Merges consecutive reads and searches into single "explore" candidates. */
function explores(events: SessionEvent[]): Candidate[] {
  const found: Candidate[] = [];
  let group: { event: SessionEvent; at: number }[] = [];
  const flush = () => {
    const reads = group.filter((item) => item.event.kind === "read");
    const searches = group.map((item) => item.event).filter((event) => event.kind === "search");
    const paths = [...new Set(reads.map((item) => (item.event as EventOf<"read">).path))];
    const at = group[0]?.at ?? 0;
    const from = group.map((item) => item.event.id);
    const early = at < events.length / 3 ? 18 : 0;
    if (paths.length > 0 && paths.length >= searches.length / 2) {
      const data: Of<"read"> = { paths: paths.slice(0, 40), total: paths.length };
      found.push({ action: "read", data, at, from, rank: 34 + early + 5 * Math.log(1 + paths.length) });
    } else if (searches.length > 0) {
      const best = searches.reduce((top, event) => ((event.hits ?? 0) > (top.hits ?? 0) ? event : top));
      const data: Of<"search"> = { query: cropLine(best.query), hits: best.hits ?? null, paths: paths.slice(0, 40) };
      found.push({ action: "search", data, at, from, rank: 28 + early + 4 * Math.log(1 + searches.length) });
    }
    group = [];
  };
  for (const [at, event] of events.entries()) {
    if (event.agent !== "main") continue;
    if (event.kind === "read" || event.kind === "search") group.push({ event, at });
    else if (!isAside(event)) flush();
  }
  flush();
  return found;
}

/** Merges edits to the same file within one turn into single "build" candidates. */
function builds(events: SessionEvent[], fixes: Set<string>): Candidate[] {
  const found = new Map<string, { at: number; edits: EventOf<"edit">[]; fix: boolean }>();
  let turn = 0;
  for (const [at, event] of events.entries()) {
    if (event.kind === "prompt") turn++;
    if (event.kind !== "edit") continue;
    const fix = fixes.has(event.id);
    const key = fix ? event.id : `${turn}\n${event.path}`;
    const group = found.get(key) ?? { at, edits: [], fix };
    group.edits.push(event);
    found.set(key, group);
  }
  return [...found.values()].map(({ at, edits, fix }) => {
    const added = edits.reduce((sum, event) => sum + event.added, 0);
    const removed = edits.reduce((sum, event) => sum + event.removed, 0);
    const path = (edits[0] as EventOf<"edit">).path;
    const lines = excerpt(edits.flatMap((event) => event.hunks ?? []));
    const code = /\.(md|mdx|txt|json|ya?ml|toml|cfg|ini|env|gitignore|svg|csv|jsonl)$/i.test(path) ? -14 : 0;
    const tests = TEST_FILE.test(path) ? -7 : 0;
    const data: Of<"edit"> = { path, added, removed, lines, others: [], fix };
    return {
      action: "edit",
      data,
      at,
      from: edits.map((event) => event.id),
      rank: 38 + code + tests + 4 * Math.log(1 + added + removed) + 2 * Math.log(edits.length),
      ...(fix ? { role: "fix" as const } : {}),
    };
  });
}

function shellBeat(event: EventOf<"shell">, ok: boolean, tries: number): Of<"shell"> {
  return {
    command: cropLine(keyCommand(event.command)),
    class: event.class,
    ok,
    exit: event.exit === 0 && !ok ? null : (event.exit ?? null),
    tries,
    output: outputLines(event.tail ?? [], ok, ok ? 4 : 6),
  };
}

/** Failure streaks, plus the passes that ended them. */
function checks(events: SessionEvent[], struggles: Struggle[], main: Struggle | undefined): Candidate[] {
  const index = new Map(events.map((event, at) => [event.id, at]));
  const found: Candidate[] = [];
  const covered = new Set<string>();
  for (const struggle of struggles) {
    const isCheck = ["test", "build", "lint"].includes(struggle.class);
    const last = struggle.failures.at(-1) as EventOf<"shell">;
    const tries = struggle.failures.length;
    const weight = (struggle.pass ? 12 : 0) + (isCheck ? 14 : 0) + 6 * Math.log(tries);
    for (const event of struggle.failures) covered.add(event.id);
    found.push({
      action: "shell",
      data: shellBeat(last, false, tries),
      at: index.get(last.id) ?? 0,
      from: struggle.failures.map((event) => event.id),
      rank: struggle === main ? 95 : 36 + weight,
      ...(struggle === main ? { role: "failure" as const } : {}),
    });
    if (!struggle.pass) continue;
    covered.add(struggle.pass.id);
    found.push({
      action: "shell",
      data: shellBeat(struggle.pass, true, 0),
      at: index.get(struggle.pass.id) ?? 0,
      from: [struggle.pass.id],
      rank: struggle === main ? 72 : 20 + weight,
      ...(struggle === main ? { role: "pass" as const } : {}),
    });
  }
  const passes = events.filter(
    (event): event is EventOf<"shell"> =>
      event.kind === "shell" && event.ok === true && !covered.has(event.id) && ["test", "build"].includes(event.class),
  );
  const final = passes.at(-1);
  if (final) {
    found.push({
      action: "shell",
      data: shellBeat(final, true, 0),
      at: index.get(final.id) ?? 0,
      from: [final.id],
      rank: final.class === "test" ? 52 : 40,
    });
  }
  return found;
}

/** One candidate per host, ranked low: a request alone is rarely a story. */
function requests(events: SessionEvent[]): Candidate[] {
  const hosts = new Map<string, Candidate>();
  for (const [at, event] of events.entries()) {
    if (event.kind !== "net") continue;
    const known = hosts.get(event.host);
    if (known) {
      known.from.push(event.id);
      known.rank += 1;
      continue;
    }
    const data: Of<"net"> = { method: event.method, host: event.host, status: event.status ?? null };
    hosts.set(event.host, { action: "net", data, at, from: [event.id], rank: 26 });
  }
  return [...hosts.values()];
}

/** All subagents in a session become one beat with a lane each. */
function agents(events: SessionEvent[]): Candidate[] {
  const spawned = events.flatMap((event, at) => (event.kind === "agent" && event.op === "spawned" ? [{ event, at }] : []));
  const first = spawned[0];
  if (!first) return [];
  const lanes = spawned.map(({ event }) => ({
    name: cropLine(event.role, 0, 24),
    actions: events.filter((other) => other.agent === event.child && !["think", "say"].includes(other.kind)).length,
    ok: !events.some((other) => other.kind === "agent" && other.op === "finished" && other.child === event.child && other.ok === false),
  }));
  const data: Of<"agents"> = { lanes: lanes.sort((a, b) => b.actions - a.actions).slice(0, 6), total: spawned.length };
  return [
    { action: "agents", data, at: first.at, from: spawned.map(({ event }) => event.id), rank: 58 + 6 * Math.log(spawned.length) },
  ];
}

/** Total change per file, largest first, with noise already removed. */
export function fileChanges(events: SessionEvent[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const event of events) {
    if (event.kind !== "edit") continue;
    const file = files.get(event.path) ?? { path: event.path, added: 0, removed: 0 };
    file.added += event.added;
    file.removed += event.removed;
    files.set(event.path, file);
  }
  return [...files.values()].sort((a, b) => b.added + b.removed - (a.added + a.removed));
}

/** Everything the ranking step needs to know about a session. */
export interface Material {
  events: SessionEvent[];
  candidates: Candidate[];
  struggle: Struggle | undefined;
  files: FileChange[];
  /** Whether the session's last check of any kind passed. */
  ok: boolean;
}

/**
 * Merges a session's events into candidate beats and drops the noise.
 *
 * One struggle is chosen as the spine of the story: the longest streak that
 * ended in a pass, preferring real checks over stray failed commands. Its
 * failure, fix, and pass outrank any ordinary edit.
 */
export function gather(session: Session): Material {
  const events = dropNoise(session.events);
  const struggles = findStruggles(events);
  const weight = (item: Struggle) =>
    (item.pass ? 100 : 0) + (item.fix ? 50 : 0) + (["test", "build", "lint"].includes(item.class) ? 200 : 0) + item.failures.length;
  const main = struggles
    .filter((item) => item.pass || ["test", "build", "lint"].includes(item.class))
    .reduce<Struggle | undefined>((top, item) => (!top || weight(item) > weight(top) ? item : top), undefined);
  const fixes = new Set(main?.fix ? [main.fix.id] : []);
  const edits = builds(events, fixes);
  for (const edit of edits) if (edit.role === "fix") edit.rank = 92;
  const lastCheck = events.findLast(
    (event) => event.kind === "shell" && event.agent === "main" && event.ok !== undefined && ["test", "build"].includes(event.class),
  );
  return {
    events,
    candidates: [...explores(events), ...edits, ...checks(events, struggles, main), ...requests(events), ...agents(events)],
    struggle: main,
    files: fileChanges(events),
    ok: lastCheck?.ok !== false,
  };
}
