import { isAbsolute, join, relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { Header, Session, SessionEvent } from "@atogaki/schema";
import type { Adapter, RawEvent, RawShell, SessionRef } from "./adapter.js";
import { redactSession, type RedactOptions } from "./redact.js";
import { classify, outputFailed, outputPassed, refineShell } from "./shell.js";

const TAIL = 10;
const MAX_HUNK_LINES = 400;
const FAILED_LINE = /\b[1-9]\d* (tests? )?fail|\bFAIL|×|✗|\berror\b|Error:/i;

/**
 * Keeps the lines of output worth showing: the end of a run that passed, or
 * the part of a failed run around its first complaint.
 */
function excerpt(output: string, failed: boolean): string[] {
  const lines = stripVTControlCharacters(output)
    .split("\n")
    .map((line) => line.replace(/.*\r(?!$)/, "").trimEnd())
    .filter((line) => line.trim() !== "");
  const first = failed ? lines.findIndex((line) => FAILED_LINE.test(line)) : -1;
  if (first >= 0 && first < lines.length - TAIL) return lines.slice(first, first + TAIL);
  return lines.slice(-TAIL);
}

/** Assigns class, outcome, and a trimmed output to a raw shell event. */
function settle(raw: RawShell): Extract<SessionEvent, { kind: "shell" }> {
  const { output, cwd: _cwd, ...event } = raw;
  const kind = classify(event.command);
  const text = output ?? "";
  const failed = outputFailed(kind, text) || (event.ok === false && !outputPassed(kind, text));
  const ok = event.ok === undefined && !failed ? undefined : !failed;
  return {
    ...event,
    class: kind,
    ...(ok === undefined ? {} : { ok }),
    ...(output === undefined ? {} : { tail: excerpt(output, failed) }),
  };
}

/**
 * Reads one session through its adapter and returns it in the shared format,
 * already redacted. This is the only way sessions enter Atogaki.
 *
 * The core does the work every harness needs done the same way: classifying
 * commands, recovering reads and edits made through the shell, making paths
 * relative to the session directory, restarting the clock at zero, and noting
 * which model was behind each event.
 *
 * @throws when the session holds no readable events.
 */
export async function capture(
  adapter: Adapter,
  ref: SessionRef,
  options: RedactOptions = {},
): Promise<Session> {
  const header: Header = {
    v: 1,
    harness: adapter.id,
    session: ref.id,
    ...(ref.title ? { title: ref.title } : {}),
    fidelity: ref.fidelity ?? adapter.fidelity,
  };
  const raws: Exclude<RawEvent, { kind: "meta" }>[] = [];
  const models = new Map<string, string>();
  let root = ref.cwd;
  for await (const raw of adapter.read(ref)) {
    if (raw.kind !== "meta") {
      const model = raw.kind === "prompt" ? undefined : models.get(raw.agent);
      raws.push(model ? { ...raw, model } : raw);
      continue;
    }
    const agent = raw.agent ?? "main";
    if (raw.model) models.set(agent, raw.model);
    if (raw.model && agent === "main") header.model = raw.model;
    if (raw.title) header.title = raw.title;
    root ??= raw.cwd;
  }
  if (raws.length === 0) throw new Error(`no readable events in ${ref.path}`);

  const place = (path: string, cwd = root) => {
    const full = isAbsolute(path) || !cwd ? path : join(cwd, path);
    const inside = root && isAbsolute(full) ? relative(root, full) : full;
    return inside.startsWith("..") ? full : inside || ".";
  };
  const shorten = (raw: RawShell): RawShell =>
    root && raw.output ? { ...raw, output: raw.output.replaceAll(`${root}/`, "") } : raw;
  const written = new Set<string>();
  const start = Math.min(...raws.map((raw) => raw.t ?? Infinity));
  if (Number.isFinite(start)) header.started = new Date(start).toISOString();
  const events = raws
    .map((raw) => ({ ...raw, t: raw.t === null ? null : raw.t - start }))
    .sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
    .flatMap((raw): SessionEvent[] => {
      const cwd = "cwd" in raw ? raw.cwd : undefined;
      const rows = raw.kind === "shell" ? refineShell(settle(shorten(raw as RawShell)), written) : [raw as SessionEvent];
      return rows.map((row) => {
        if (row.kind === "read") return { ...row, path: place(row.path, cwd) };
        // Listing a folder is a search for its path.
        if (row.kind === "search" && root && (row.query === root || row.query.startsWith(`${root}/`))) return { ...row, query: place(row.query) };
        if (row.kind === "gate" && root) return { ...row, what: row.what.replaceAll(`${root}/`, "") };
        if (row.kind !== "edit") return row;
        let room = MAX_HUNK_LINES;
        const hunks = row.hunks?.map((hunk) => {
          const kept = hunk.slice(0, room);
          room -= kept.length;
          return kept;
        });
        return {
          ...row,
          path: place(row.path, cwd),
          ...(hunks ? { hunks: hunks.filter((hunk) => hunk.length > 0) } : {}),
        };
      });
    });
  return redactSession({ header, events }, options);
}
