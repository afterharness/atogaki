import type { Step, Storyboard } from "@ekonte/schema";

/** A step without the parts that are the same for all of them. */
type Draft = { [A in Step["action"]]: { action: A; data: Extract<Step, { action: A }>["data"] } & Partial<Pick<Step, "agent" | "seconds" | "spotlight" | "also" | "meanwhile">> }[Step["action"]];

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

/** An invented session with every action, several agents, and two failures. */
const DRAFTS: Draft[] = [
  { action: "prompt", seconds: 2.5, data: { text: "Add rate limiting to the public API, and keep every existing test green while you are at it." } },
  { action: "read", seconds: 1.4, data: { paths: FILES.slice(0, 6), total: 6 } },
  { action: "search", seconds: 1, data: { query: "rateLimit", hits: 9, paths: [] } },
  { action: "search", seconds: 1, data: { query: "middleware\\(", hits: 3, paths: FILES.slice(1, 4) } },
  { action: "read", seconds: 0.6, data: { paths: FILES.slice(8, 9), total: 1 } },
  { action: "edit", seconds: 1.4, data: { path: "src/limiter.ts", added: 64, removed: 2, created: true, lines: [...LINES] }, also: FILES.slice(9, 13).map((path) => ({ path, added: 30, removed: 4 })) },
  { action: "web", seconds: 0.8, data: { method: "GET", host: "registry.npmjs.org", status: 200 } },
  { action: "run", seconds: 0.6, data: { command: "npm install ioredis", class: "install", ok: true, exit: 0, output: [] } },
  { action: "edit", seconds: 3, data: { path: "src/api/router.ts", added: 32, removed: 3, lines: [...LONG] } },
  { action: "run", seconds: 1.1, data: { command: "pnpm test", class: "test", ok: false, exit: 1, output: FAIL } },
  { action: "edit", seconds: 1, data: { path: "src/limiter.ts", added: 4, removed: 4, lines: LINES.slice(1, 4) } },
  { action: "run", seconds: 1.1, data: { command: "pnpm test", class: "test", ok: false, exit: 1, output: FAIL.slice(1) } },
  { action: "edit", seconds: 2, spotlight: true, data: { path: "src/limiter.ts", added: 1, removed: 1, lines: [{ op: "-", text: "return n <= this.max;" }, { op: "+", text: "return n < this.max;" }] } },
  { action: "run", seconds: 1.1, data: { command: "pnpm test", class: "test", ok: true, exit: 0, output: ["Tests  12 passed (12)"] } },
  { action: "commit", seconds: 0.8, data: { subject: "feat: limit requests per key" } },
  { action: "prompt", seconds: 1.4, data: { text: "Now review it, and document the limits." } },
  { action: "spawn", seconds: 0.9, data: { agents: [{ id: "a1", name: "review the limiter" }, { id: "a2", name: "write the docs" }, { id: "a3", name: "load test" }] } },
  { action: "read", agent: "a1", seconds: 1, data: { paths: FILES.slice(0, 4), total: 4 }, meanwhile: [
    { agent: "a2", action: "search", text: "windowMs" }, { agent: "a3", action: "read", text: "src/server.ts" }, { agent: "a3", action: "edit", text: "bench/load.mjs", added: 58 },
  ] },
  { action: "edit", agent: "a2", seconds: 1.2, data: { path: "docs/limits.md", added: 40, removed: 0, lines: [{ op: "+", text: "## Limits" }, { op: "+", text: "Every key may send 100 requests a minute." }] } },
  { action: "run", agent: "a3", seconds: 0.8, data: { command: "node bench/load.mjs", class: "run", ok: true, exit: 0, output: [] }, meanwhile: [{ agent: "a1", action: "run", text: "pnpm test", ok: false }] },
  { action: "edit", agent: "a1", seconds: 1, data: { path: "src/store/redis.ts", added: 18, removed: 30, lines: LINES.slice(1, 5) } },
  { action: "run", seconds: 1.1, data: { command: "pnpm build", class: "build", ok: true, exit: 0, output: [] } },
  { action: "commit", seconds: 0.8, data: { subject: "docs: explain the limits" } },
  { action: "end", seconds: 2.6, data: { ok: true, files: 9, added: 1284, removed: 197 } },
];

/**
 * Storyboards for testing packs: every action with full data, the same with
 * almost none, and a tiny one that ends badly. Invented, so nothing private
 * is ever needed to develop a pack.
 */
export function sampleBoards(pack: string): { full: Storyboard; bare: Storyboard; tiny: Storyboard } {
  const board = (name: string, seed: number, drafts: Draft[]): Storyboard => ({
    v: 2,
    title: "Add rate limiting to the public API",
    source: { harness: "sample", models: ["sample-model-large-5", "sample-model-small-5"] },
    mode: "public",
    score: 60,
    tier: "saga",
    cut: "standard",
    seed,
    pack,
    steps: drafts.map((draft, index) => ({ agent: "main", seconds: 1, ...structuredClone(draft), id: `${name}${index + 1}` }) as Step),
  });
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
  return { full: board("f", 3, DRAFTS), bare: board("b", 4, bare), tiny: board("t", 5, tiny) };
}
