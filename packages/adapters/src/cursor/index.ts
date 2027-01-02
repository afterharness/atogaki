import { basename, extname } from "node:path";
import type { Adapter } from "../adapter.js";
import { listStores, listTranscripts, openStore, openTranscript, readCli } from "./cli.js";
import { listIde, readIde } from "./ide.js";

/**
 * Cursor, the editor and the CLI. They save the same kind of chat in three
 * places, which do not keep the same things, so each session says what it can
 * supply:
 *
 * - The editor has one database for all chats, with times, results, and diffs.
 * - The CLI has a database per chat under `~/.cursor/chats`. Messages in it
 *   have results, but no times.
 * - Both also write transcripts under `~/.cursor/projects`, with neither. They
 *   only count when nothing else is left of a chat.
 *
 * Cursor publishes none of these formats. This was written from what other
 * projects found out about them, and checked against the editor's database of
 * 2025 and a chat of the CLI of December 2026. Cursor became Grok Build on November 30, 2026, whose new chats the
 * adapter of that name reads.
 */
export const cursor: Adapter = {
  id: "cursor",
  name: "Cursor",
  fidelity: { time: true, output: true, hunks: true, agents: true },

  async list() {
    // One store that cannot be read must not hide the others.
    const [ide, stores] = await Promise.all([listIde().catch(() => []), listStores().catch(() => [])]);
    const best = [...new Map([...stores, ...ide].map((ref) => [ref.id, ref])).values()];
    const rest = await listTranscripts(new Set(best.map((ref) => ref.id))).catch(() => []);
    return [...best, ...rest].sort((a, b) => b.updated - a.updated);
  },

  async open(path) {
    if (basename(path) === "store.db") return openStore(path, { agents: true });
    return extname(path) === ".jsonl" ? openTranscript(path) : null;
  },

  async *read(ref) {
    yield* extname(ref.path) === ".vscdb" ? readIde(ref) : await readCli(ref);
  },
};
