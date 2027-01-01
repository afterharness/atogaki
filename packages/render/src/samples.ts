import { toAbstract } from "@atogaki/director";
import { ACTIONS, OPEN_SECONDS, type Action, type Step, type Storyboard } from "@atogaki/schema";
import type { Casting, FilmData } from "@atogaki/stage";
import { matches, type PackRef } from "./pack.js";

/** A step without the parts that are the same for all of them. */
type Draft = { [A in Step["action"]]: { action: A; data: Extract<Step, { action: A }>["data"] } & Partial<Pick<Step, "agent" | "seconds" | "spotlight" | "phase" | "also" | "meanwhile">> }[Step["action"]];

const FILES = [
  "src/limiter.ts", "src/api/router.ts", "src/api/middleware/auth.ts", "src/store/redis.ts", "src/store/memory.ts",
  "test/limiter.test.ts", "src/config.ts", "src/api/errors.ts", "docs/limits.md", "src/api/handlers/search.ts",
  "src/metrics/counters.ts", "src/server.ts", "src/api/handlers/login.ts", "src/store/index.ts", "test/router.test.ts",
];

const LINES = [
  { op: " ", text: "take(key: string): boolean {" },
  { op: "-", text: "  const n = this.store.get(key);" },
  { op: "-", text: "  return n <= this.max;" },
  { op: "+", text: "  const n = this.store.incr(key);" },
  { op: "+", text: "  this.store.expire(key, this.windowMs / 1000, 'N…" },
  { op: "+", text: "  return n < this.max;" },
  { op: " ", text: "}" },
] as const;

/** More code than fits on a panel, with a line too long for one. */
const LONG = [
  { op: "+", text: "export async function sweep(store: Store, limits: Map<string, Limit>, now = Date.now(), options: SweepOptions = {}): Promise<number> {" },
  ...Array.from({ length: 24 }, (_, index) => ({ op: "+" as const, text: `  if (limits.has(keys[${index}])) await store.expire(keys[${index}], now);` })),
  { op: "+", text: "}" },
] as const;

const FAIL = ["FAIL  test/limiter.test.ts", "AssertionError: expected 429, got 200"];

const ALSO = FILES.slice(9, 13).map((path) => ({ path, added: 30, removed: 4 }));

/** An invented session with every action, several agents, and two failures. */
const DRAFTS: Draft[] = [
  { action: "prompt", seconds: 2.5, data: { text: "Add rate limiting to the public API, and keep every existing test green while you are at it." } },
  { action: "read", phase: "explore", seconds: 1.4, data: { paths: FILES.slice(0, 6), total: 6 } },
  { action: "search", phase: "explore", seconds: 1, data: { query: "rateLimit", hits: 9, paths: [] } },
  { action: "search", phase: "explore", seconds: 1, data: { query: "middleware\\(", hits: 3, paths: FILES.slice(1, 4) } },
  { action: "read", phase: "explore", seconds: 0.6, data: { paths: FILES.slice(8, 9), total: 1 } },
  { action: "edit", phase: "change", seconds: 1.4, data: { path: "src/limiter.ts", added: 64, removed: 2, created: true, lines: [...LINES] }, also: ALSO },
  { action: "web", phase: "change", seconds: 0.8, data: { method: "GET", host: "registry.npmjs.org", status: 200 } },
  { action: "run", phase: "change", seconds: 0.6, data: { command: "npm install ioredis", class: "install", ok: true, exit: 0, output: [] } },
  { action: "edit", phase: "change", seconds: 3, data: { path: "src/api/router.ts", added: 32, removed: 3, lines: [...LONG] } },
  { action: "run", phase: "verify", seconds: 1.1, data: { command: "pnpm test", class: "test", ok: false, exit: 1, output: FAIL } },
  { action: "edit", phase: "change", seconds: 1, data: { path: "src/limiter.ts", added: 4, removed: 4, lines: LINES.slice(1, 4) } },
  { action: "run", phase: "verify", seconds: 1.1, data: { command: "pnpm test", class: "test", ok: false, exit: 1, output: FAIL.slice(1) } },
  { action: "edit", phase: "change", seconds: 2, spotlight: true, data: { path: "src/limiter.ts", added: 1, removed: 1, lines: [{ op: "-", text: "return n <= this.max;" }, { op: "+", text: "return n < this.max;" }] } },
  { action: "run", phase: "verify", seconds: 1.1, data: { command: "pnpm test", class: "test", ok: true, exit: 0, output: ["Tests  12 passed (12)"] } },
  { action: "commit", phase: "ship", seconds: 0.8, data: { subject: "feat: limit requests per key" } },
  { action: "prompt", seconds: 1.4, data: { text: "Now review it, and document the limits." } },
  { action: "spawn", phase: "explore", seconds: 0.9, data: { agents: [{ id: "a1", name: "review the limiter" }, { id: "a2", name: "write the docs" }, { id: "a3", name: "load test" }] } },
  { action: "read", phase: "explore", agent: "a1", seconds: 1, data: { paths: FILES.slice(0, 4), total: 4 }, meanwhile: [
    { agent: "a2", action: "search", text: "windowMs" }, { agent: "a3", action: "read", text: "src/server.ts" }, { agent: "a3", action: "edit", text: "bench/load.mjs", added: 58 },
  ] },
  { action: "edit", phase: "change", agent: "a2", seconds: 1.2, data: { path: "docs/limits.md", added: 40, removed: 0, lines: [{ op: "+", text: "## Limits" }, { op: "+", text: "Every key may send 100 requests a minute." }] } },
  { action: "run", phase: "change", agent: "a3", seconds: 0.8, data: { command: "node bench/load.mjs", class: "run", ok: true, exit: 0, output: [] }, meanwhile: [{ agent: "a1", action: "run", text: "pnpm test", ok: false }] },
  { action: "edit", phase: "change", agent: "a1", seconds: 1, data: { path: "src/store/redis.ts", added: 18, removed: 30, lines: LINES.slice(1, 5) } },
  { action: "run", phase: "verify", seconds: 1.1, data: { command: "pnpm build", class: "build", ok: true, exit: 0, output: [] } },
  { action: "commit", phase: "ship", seconds: 0.8, data: { subject: "docs: explain the limits" } },
  { action: "end", seconds: 2.6, data: { ok: true, files: 9, added: 1284, removed: 197 } },
];

/** The jobs of a large team, which begin alike, as they often do. */
const CROWD = ["limiter", "router", "redis store", "dashboard page", "load tests", "documentation"].map((job, index) => ({ id: `c${index + 1}`, name: `Build the ${job}` }));

/** What the others in a large team do while the film follows one of them. */
const aside = (...members: number[]) => members.map((nth) => ({ agent: `c${nth}`, action: "edit" as const, text: FILES[nth + 3] as string, added: 130 * nth, removed: 9 * nth }));

/** An invented session with as many subagents as a film follows, which it shows one at a time. */
const TEAM: Draft[] = [
  { action: "prompt", seconds: 2, data: { text: "Split the rate limiter up between six subagents." } },
  { action: "spawn", seconds: 0.9, data: { agents: CROWD.slice(0, 4) } },
  { action: "read", agent: "c1", seconds: 1.2, data: { paths: FILES.slice(0, 4), total: 4 }, meanwhile: aside(2) },
  { action: "edit", agent: "c1", seconds: 3, data: { path: "src/limiter.ts", added: 64, removed: 2, created: true, lines: [...LINES] }, also: ALSO, meanwhile: aside(3, 4) },
  { action: "search", agent: "c2", seconds: 1, data: { query: "middleware\\(", hits: 3, paths: FILES.slice(1, 4) } },
  { action: "edit", agent: "c2", seconds: 3, data: { path: "src/api/router.ts", added: 1432, removed: 36, lines: [...LONG] }, meanwhile: aside(1, 4) },
  { action: "spawn", seconds: 0.9, data: { agents: CROWD.slice(4) } },
  { action: "web", agent: "c5", seconds: 0.8, data: { method: "GET", host: "registry.npmjs.org", status: 200 } },
  { action: "run", agent: "c5", seconds: 1, data: { command: "pnpm test", class: "test", ok: false, exit: 1, output: FAIL }, meanwhile: aside(3, 6) },
  { action: "edit", agent: "c5", seconds: 2, spotlight: true, data: { path: "src/limiter.ts", added: 1, removed: 1, lines: [...LINES.slice(1, 4)] } },
  { action: "run", agent: "c5", seconds: 1, data: { command: "pnpm test", class: "test", ok: true, exit: 0, output: ["Tests  12 passed (12)"] }, meanwhile: aside(2, 4) },
  { action: "commit", agent: "c6", seconds: 0.8, data: { subject: "feat: limit requests per key" } },
  { action: "end", seconds: 2.6, data: { ok: true, files: 12, added: 2410, removed: 118 } },
];

const boardOf = (pack: string, prefix: string, seed: number, drafts: Draft[]): Storyboard => ({
  v: 2,
  title: "Add rate limiting to the public API",
  source: { harness: "sample", models: ["sample-model-large-5", "sample-model-small-5"] },
  mode: "public",
  score: 60,
  tier: "saga",
  cut: "standard",
  seed,
  pack,
  steps: drafts.map((draft, index) => ({ agent: "main", seconds: 1, ...structuredClone(draft), id: `${prefix}${index + 1}` }) as Step),
});

/**
 * Storyboards for testing packs: every action with full data, the same with
 * almost none, the same with all text hidden, one with a large team, and a
 * tiny one that ends badly.
 * Invented, so nothing private is ever needed to develop a pack.
 */
export function sampleBoards(pack: string): { full: Storyboard; bare: Storyboard; abstract: Storyboard; crowd: Storyboard; tiny: Storyboard } {
  const bare = DRAFTS.map((draft): Draft => {
    const data = structuredClone(draft.data) as Record<string, unknown>;
    for (const key of ["lines", "output"]) if (key in data) data[key] = [];
    for (const key of ["hits", "status", "exit"]) if (key in data) data[key] = null;
    return { ...draft, data } as Draft;
  });
  const tiny: Draft[] = [
    { action: "prompt", seconds: 2, data: { text: "fix the typo" } },
    { action: "edit", data: { path: "README.md", added: 1, removed: 1, lines: [{ op: "-", text: "teh" }, { op: "+", text: "the" }] } },
    { action: "run", data: { command: "npm test", class: "test", ok: false, exit: 1, output: [] } },
    { action: "end", seconds: 2, data: { ok: false, files: 1, added: 1, removed: 1 } },
  ];
  const full = boardOf(pack, "f", 3, DRAFTS);
  return { full, bare: boardOf(pack, "b", 4, bare), abstract: toAbstract(full), crowd: { ...boardOf(pack, "w", 6, TEAM), inTurn: true }, tiny: boardOf(pack, "t", 5, tiny) };
}

/** How many kinds of moments there are for a cold open to show. */
export const MOMENTS = 3;

/**
 * All cold opens of a pack, each with a failure, a change, and a result, to be
 * played after each other before a film.
 * @param wanted ids to show, or all when there are none.
 */
export function openingReel({ id: pack, openings }: PackRef, { steps }: Storyboard, wanted: string[] = []): NonNullable<FilmData["openings"]> {
  const moments = [steps.find((step) => step.action === "run" && !step.data.ok), steps.find((step) => step.spotlight), steps.at(-1)];
  return Object.keys(openings)
    .map((name) => `${pack}/${name}`)
    .filter((id) => wanted.length === 0 || wanted.some((pattern) => matches(id, pattern)))
    .flatMap((id) => moments.map((step) => ({ id, step: step?.id ?? "", seconds: OPEN_SECONDS })));
}

/** Seconds for a step that shows off an animation: as long as a step of its kind can get in a real film. */
const LONGEST: Partial<Record<Action, number>> = { prompt: 4, edit: 5 };

/**
 * An invented session in which every one of a pack's animations plays once,
 * in the order of a session. Which animation gets which step is in `cast`.
 * @param wanted ids to show, or all when there are none.
 */
export function castBoard({ id: pack, animations }: PackRef, name: string, wanted: string[] = []): { board: Storyboard; cast: Casting } {
  const drafts: { draft: Draft; id: string }[] = [];
  const data: Casting["data"] = {};
  const hidden: Casting["hidden"] = {};
  const covered = toAbstract(boardOf(name, "h", 3, DRAFTS)).steps;
  for (const action of ACTIONS) {
    const samples = DRAFTS.filter((draft) => draft.action === action);
    data[action] = samples.map((draft) => draft.data);
    hidden[action] = covered.filter((step) => step.action === action).map((step) => step.data);
    const ids = (animations[action] ?? []).map((item) => `${pack}/${item}`).filter((id) => wanted.length === 0 || wanted.some((pattern) => matches(id, pattern)));
    for (const [index, id] of ids.entries()) {
      const { data: sample } = samples[index % samples.length] as Draft;
      const extra =
        action === "edit" ? { created: false, path: FILES[index % FILES.length] }
        : action === "spawn" ? { agents: ["review", "docs", "load test"].map((agent, at) => ({ id: `s${index}-${at}`, name: agent })) }
        : {};
      const draft = { action, data: { ...sample, ...extra }, seconds: LONGEST[action] ?? 2, ...(action === "edit" ? { also: ALSO } : {}) } as Draft;
      drafts.push({ draft, id });
    }
  }
  // A film starts with a prompt and ends with its numbers, also when the pack has nothing to show for them.
  if (drafts[0]?.draft.action !== "prompt") drafts.unshift({ draft: { ...(DRAFTS[0] as Draft), seconds: 0.5 }, id: "" });
  if (drafts.at(-1)?.draft.action !== "end") drafts.push({ draft: { ...(DRAFTS.at(-1) as Draft), seconds: 0.5 }, id: "" });
  // Files that are there anyway, since the steps of a small pack may not visit any.
  const repo = FILES.map((path, index) => ({ path, lines: 40 + ((index * 67) % 260) }));
  return { board: { ...boardOf(name, "c", 3, drafts.map(({ draft }) => draft)), repo }, cast: { ids: drafts.map(({ id }) => id), data, hidden } };
}
