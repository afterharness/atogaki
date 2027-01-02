import type { EventOf, Fidelity, SessionEvent } from "@atogaki/schema";

/** Points at one saved session without reading it. */
export interface SessionRef {
  id: string;
  harness: string;
  /** Where the harness keeps it: usually a file, or a database. */
  path: string;
  /** Directory the session ran in; decides the repo and its policy. */
  cwd?: string;
  title?: string;
  /** Last change, in milliseconds since the epoch. */
  updated: number;
  /** What this session can supply, when that is not what its harness usually does. */
  fidelity?: Fidelity;
}

/**
 * A shell command as an adapter reports it: whole output, no class. The core
 * assigns the class and trims the output, so harnesses cannot disagree.
 */
export type RawShell = Omit<EventOf<"shell">, "class" | "tail"> & {
  output?: string;
  /** Directory the command ran in, when it differs from the session's. */
  cwd?: string;
};

/** Session facts that arrive among the events; later ones win. */
export interface RawMeta {
  kind: "meta";
  /** What the agent uses from here on. Comes before the events it applies to. */
  model?: string;
  /** The agent the model belongs to; the main one unless given. */
  agent?: string;
  title?: string;
  /** Session directory, when the reference did not already know it. */
  cwd?: string;
}

/** What `read` yields. Lives in memory only: nothing here is redacted yet. */
export type RawEvent = Exclude<SessionEvent, { kind: "shell" }> | RawShell | RawMeta;

/**
 * Translates one harness's saved sessions into the shared event format.
 *
 * Adapters are tolerant: an unreadable row is skipped, an unknown action
 * becomes a `tool` event, and only a session with no readable rows at all is
 * an error.
 */
export interface Adapter {
  id: string;
  /** Human name, for pickers. */
  name: string;
  /** Sessions found on this machine, newest first. */
  list(): Promise<SessionRef[]>;
  /** Opens a session file given by path; null when it is not this harness's. */
  open(path: string): Promise<SessionRef | null>;
  read(ref: SessionRef): AsyncIterable<RawEvent>;
  fidelity: Fidelity;
}
