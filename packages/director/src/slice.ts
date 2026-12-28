import type { Session, SessionEvent } from "@ekonte/schema";

/** Subjects of the commits made in a shell command, in order. */
export function commitSubjects(command: string): string[] {
  if (!/\bgit\b[^\n;&|]*\bcommit\b/.test(command)) return [];
  return [...command.matchAll(/\bcommit\b[^\n;&|]*?\s-\w*m\s*(["'])([\s\S]*?)\1/g)].map((match) => (match[2] ?? "").split("\n")[0]?.trim() ?? "");
}

/** When a commit was made, and those before it, newest first. In milliseconds. */
export interface CommitTime {
  at: number;
  earlier: number[];
}

/**
 * Index of the event that was running at a moment. Writes that came after the
 * command in the same event belong to whatever is done next.
 */
function eventAt(events: SessionEvent[], time: number): number {
  const last = events.findLastIndex((event) => event.t !== null && event.t <= time);
  const command = events.findLastIndex((event, at) => at <= last && event.t === events[last]?.t && event.kind === "shell");
  return command >= 0 ? command : last;
}

/**
 * The events behind a commit, found by the clock: back to the closest earlier
 * commit that leaves some edits in between, since one command can make
 * several commits. Null when the session was not running at the time.
 */
function sliceByTime(session: Session, commit: CommitTime): SessionEvent[] | null {
  const { events, header } = session;
  const started = Date.parse(header.started ?? "");
  const lastEvent = events.findLast((event) => event.t !== null);
  if (!Number.isFinite(started) || !lastEvent) return null;
  // Git keeps whole seconds, so a commit may look up to a second too early.
  const position = (time: number) => eventAt(events, time - started + 999);
  if (commit.at + 999 < started || commit.at > started + (lastEvent.t ?? 0) + (lastEvent.ms ?? 0) + 60_000) return null;
  const to = position(commit.at);
  for (const time of [...commit.earlier, -Infinity]) {
    const part = events.slice(position(time) + 1, to + 1);
    if (part.some((event) => event.kind === "edit")) return part;
  }
  return null;
}

/**
 * Cuts a session down to the work behind one commit: everything after the
 * previous commit, up to and including this one. The prompt is not repeated;
 * the commit's subject stands in for it.
 *
 * @param time when the commit was made. Without it, or in a session without a
 * clock, the commit is looked up by its subject among the session's commands.
 * @throws when the session did not make that commit.
 */
export function sliceCommit(session: Session, subject: string, time?: CommitTime): Session {
  const timed = time && sliceByTime(session, time);
  if (timed) return { header: { ...session.header, title: subject }, events: timed };
  const { events } = session;
  const commits = events.flatMap((event, at) =>
    event.kind === "shell" && event.ok !== false ? commitSubjects(event.command).map((name) => ({ name, at })) : [],
  );
  const index = commits.findLastIndex((commit) => commit.name === subject.trim());
  const commit = commits[index];
  if (!commit) throw new Error(`no commit "${subject}" in this session`);
  const from = commits.slice(0, index).findLast((other) => other.at < commit.at)?.at ?? -1;
  const part = events.slice(from + 1, commit.at + 1);
  return { header: { ...session.header, title: subject }, events: part };
}
