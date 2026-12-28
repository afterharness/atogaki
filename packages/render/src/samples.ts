import type { Beat, Level, Storyboard } from "@ekonte/schema";

type Draft = { [A in Beat["action"]]: { action: A; data: Extract<Beat, { action: A }>["data"]; text: string; tone?: "bad" | "good" } }[Beat["action"]];

const FILES = [
  "src/limiter.ts", "src/api/router.ts", "src/api/middleware/auth.ts", "src/store/redis.ts", "src/store/memory.ts",
  "test/limiter.test.ts", "src/config.ts", "src/api/errors.ts", "docs/limits.md", "src/api/handlers/search.ts",
  "src/metrics/counters.ts", "src/server.ts",
];
const changes = FILES.map((path, index) => ({ path, added: 90 - index * 7, removed: index * 3 }));

const LINES = [
  { op: " ", text: "take(key: string): boolean {" },
  { op: "-", text: "  const n = this.store.get(key);" },
  { op: "-", text: "  return n <= this.max;" },
  { op: "+", text: "  const n = this.store.incr(key);" },
  { op: "+", text: "  this.store.expire(key, this.win…" },
  { op: "+", text: "  return n < this.max;" },
  { op: " ", text: "}" },
] as const;

/** One beat of every action, with the awkward sizes: longest lines, large counts. */
const DRAFTS: Draft[] = [
  { action: "open", data: { stamp: "FAILED", line: "3 failed tries. 1 green test run.", tone: "bad" }, text: "3 failed tries. 1 green test run.", tone: "bad" },
  { action: "prompt", data: { text: "Add rate limiting to the public API, and keep every existing test green while you are at it.", keywords: ["limiting", "public", "green"] }, text: "The ask" },
  { action: "read", data: { paths: FILES, total: 23 }, text: "First, read 23 files" },
  { action: "search", data: { query: "rateLimit", hits: 9, paths: FILES.slice(0, 3) }, text: "Hunting for “rateLimit”" },
  { action: "edit", data: { path: "src/limiter.ts", added: 64, removed: 2, lines: [...LINES], others: changes.slice(1, 7), fix: false }, text: "Building limiter.ts" },
  { action: "shell", data: { command: "pnpm test", class: "test", ok: false, exit: 1, tries: 3, output: ["FAIL  test/limiter.test.ts", "AssertionError: expected 429,", "got 200", "Tests  1 failed | 11 passed"] }, text: "Tests fail. 3 times.", tone: "bad" },
  { action: "edit", data: { path: "src/limiter.ts", added: 1, removed: 1, lines: [{ op: "-", text: "return n <= this.max;" }, { op: "+", text: "return n < this.max;" }], others: [], fix: true }, text: "Then: 1 line", tone: "good" },
  { action: "shell", data: { command: "pnpm test", class: "test", ok: true, exit: 0, tries: 0, output: ["Tests  12 passed (12)"] }, text: "All green", tone: "good" },
  { action: "net", data: { method: "GET", host: "registry.npmjs.org", status: 200 }, text: "Asking registry.npmjs.org" },
  { action: "agents", data: { lanes: [{ name: "Review the limiter", actions: 24, ok: true }, { name: "Check the docs", actions: 11, ok: true }, { name: "Load test the store", actions: 31, ok: true }, { name: "Security pass", actions: 8, ok: true }], total: 4 }, text: "4 agents, side by side" },
  { action: "payoff", data: { ok: true, stats: [{ label: "files changed", value: 12 }, { label: "lines added", value: 1284 }, { label: "lines removed", value: 197 }, { label: "failures fixed", value: 3 }], files: changes }, text: "Add rate limiting to the public API", tone: "good" },
];

/** Lengths as the director would give them; the rest get 3 seconds. */
const SECONDS: Partial<Record<Beat["action"], number>> = { prompt: 6, edit: 4.5, shell: 4, payoff: 5 };

/**
 * Storyboards for testing packs: every action at every level, with and
 * without the data that scenes may ask for. Invented, so nothing private is
 * ever needed to develop a pack.
 */
export function sampleBoards(pack: string): Storyboard[] {
  const board = (name: string, level: Level, seed: number, bare = false): Storyboard => ({
    v: 1,
    title: "Add rate limiting to the public API",
    source: { harness: "sample" },
    mode: "public",
    score: 60,
    tier: "saga",
    cut: "standard",
    seed,
    pack,
    beats: DRAFTS.filter((draft) => !(bare && "fix" in draft.data && draft.data.fix)).map((draft, index) => {
      const data = structuredClone(draft.data) as Record<string, unknown>;
      if (bare) {
        for (const key of ["lines", "output", "others", "keywords"]) if (key in data) data[key] = [];
        for (const key of ["hits", "status", "exit"]) if (key in data) data[key] = null;
        if (draft.action === "read") Object.assign(data, { paths: FILES.slice(0, 1), total: 1 });
      }
      return {
        id: `${name}-${index + 1}`,
        action: draft.action,
        seconds: SECONDS[draft.action] ?? 3,
        level,
        ...("fix" in draft.data && draft.data.fix ? { spotlight: true } : {}),
        caption: { text: draft.text, tone: draft.tone ?? "plain" },
        data,
      } as Beat;
    }),
  });
  return [board("quiet", "quiet", 1), board("standard", "standard", 2), board("rich", "rich", 3), board("bare", "standard", 4, true)];
}
