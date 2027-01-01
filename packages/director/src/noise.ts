import type { EventOf, SessionEvent, ShellClass } from "@atogaki/schema";
import { CHECKS, covers, scopeOf } from "./scope.js";

const LOCKFILES =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|go\.sum|flake\.lock|[\w.-]+\.lock)$/;
const GENERATED =
  /(^|\/)(node_modules|dist|build|out|target|vendor|coverage|\.next|\.venv|__pycache__|__snapshots__|__generated__|generated)\/|\.(min\.(js|css)|map|snap|pb\.go|g\.dart)$|_pb2\.py$|\.generated\./;
const TEMPORARY = /^(\/private)?\/(tmp|var\/folders)\/|^~\/\.(claude|codex|pi|gemini|cursor)\/|(^|\/)scratchpad\//;

/** Whether a file is output, a lockfile, or scratch work nobody wrote by hand. */
export function isNoise(path: string): boolean {
  return LOCKFILES.test(path) || GENERATED.test(path) || TEMPORARY.test(path);
}

/**
 * Removes what should never reach the screen: noise files, formatting runs,
 * edits that were rejected, and repeat passes of the same kind of check. A
 * pass right after a failure always stays, because it ends a struggle, and so
 * does one that looked at more than those before it.
 */
export function dropNoise(events: SessionEvent[]): SessionEvent[] {
  const passing = new Map<ShellClass, EventOf<"shell">[]>();
  return events.filter((event) => {
    if (event.kind === "read") return !isNoise(event.path);
    if (event.kind === "edit") {
      if (event.ok === false || isNoise(event.path)) return false;
      passing.clear();
      return true;
    }
    if (event.kind !== "shell") return true;
    if (event.class === "format") return false;
    if (event.ok !== true) {
      passing.delete(event.class);
      return true;
    }
    if (!CHECKS.has(event.class)) return true;
    const before = passing.get(event.class) ?? [];
    if (before.some((other) => covers(scopeOf(other), scopeOf(event)))) return false;
    passing.set(event.class, [...before, event]);
    return true;
  });
}
