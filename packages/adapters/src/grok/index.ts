import { basename, extname } from "node:path";
import type { Adapter, RawEvent } from "../adapter.js";
import { isCopy, listHosts, openHost, readHost } from "./host.js";
import { findTranscript, listTranscripts, openTranscript, readTranscript } from "./transcript.js";

const timeOf = (event: RawEvent): number | null => (event.kind === "meta" ? null : event.t);

/**
 * Grok Build, the CLI and the desktop app, which was Cursor until November 30,
 * 2026. Sessions are in two formats:
 *
 * - Up to version 1, the CLI has a folder per session under `~/.grok/sessions`,
 *   with everything that happened in `updates.jsonl`.
 * - The app, and the CLI since version 2, have a database per session under
 *   `~/.grok/agent-host*`, in the format of Cursor's CLI with times added. The
 *   CLI copies older sessions into one when they go on.
 *
 * The first was written from the source of Grok Build, and the second from what
 * other projects found out about it.
 */
export const grok: Adapter = {
  id: "grok",
  name: "Grok Build",
  fidelity: { time: true, output: true, hunks: true, agents: true },

  async list() {
    const [hosts, transcripts] = await Promise.all([listHosts().catch(() => []), listTranscripts().catch(() => [])]);
    const refs = [...new Map([...transcripts, ...hosts].map((ref) => [ref.id, ref])).values()];
    return refs.sort((a, b) => b.updated - a.updated);
  },

  async open(path) {
    if (basename(path) === "session.sqlite") return openHost(path);
    return extname(path) === ".jsonl" ? openTranscript(path) : null;
  },

  async *read(ref) {
    if (extname(ref.path) === ".jsonl") {
      yield* await readTranscript(ref.path);
      return;
    }
    const events = readHost(ref.path);
    const older = isCopy(ref.path) ? await findTranscript(ref.id) : undefined;
    if (!older) {
      yield* events;
      return;
    }
    // A copy has no times for what was copied, so the original tells that part.
    const before = await readTranscript(older);
    const end = Math.max(...before.map((event) => timeOf(event) ?? 0));
    yield* before;
    yield* events.filter((event) => event.kind === "meta" || (event.t ?? 0) > end);
  },
};
