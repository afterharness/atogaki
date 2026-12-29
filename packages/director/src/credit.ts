import type { SessionEvent } from "@atogaki/schema";

/** Most models a storyboard names. */
const MOST = 4;

/**
 * A model's id without what only a server needs: the provider in front, as in
 * `anthropic/claude-x` and `us.anthropic.claude-x-v1:0`, and the release date
 * behind. What is left is always a part of the original.
 */
export function modelName(id: string): string {
  const name = id.slice(id.lastIndexOf("/") + 1).replace(/^(?:[\w-]+\.)?anthropic\./, "").replace(/-v\d+(?::\d+)?$/, "");
  return name.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "").slice(0, 60) || id.slice(0, 60);
}

/**
 * The models behind a run of events: the one the main agent used most comes
 * first, then all others by how much they did.
 *
 * @param fallback for sessions whose events do not say which model did them.
 */
export function creditModels(events: SessionEvent[], fallback?: string): string[] {
  const counts = new Map<string, { main: number; all: number }>();
  for (const { model, agent } of events) {
    if (!model) continue;
    const name = modelName(model);
    const count = counts.get(name) ?? { main: 0, all: 0 };
    counts.set(name, { main: count.main + (agent === "main" ? 1 : 0), all: count.all + 1 });
  }
  if (counts.size === 0) return fallback ? [modelName(fallback)] : [];
  const ranked = [...counts].sort(([, a], [, b]) => b.all - a.all).map(([name]) => name);
  const lead = [...counts].sort(([, a], [, b]) => b.main - a.main || b.all - a.all)[0]?.[0] as string;
  return [lead, ...ranked.filter((name) => name !== lead)].slice(0, MOST);
}
