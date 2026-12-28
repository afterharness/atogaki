import { z } from "zod";

/**
 * What a harness is able to supply. The director reads these flags to avoid
 * scenes the session cannot support, and to leave signals out of the
 * difficulty score instead of counting them as zero.
 */
export const Fidelity = z.object({
  time: z.boolean().describe("Events carry a clock"),
  output: z.boolean().describe("Shell events carry command output"),
  hunks: z.boolean().describe("Edits carry changed lines"),
  agents: z.boolean().describe("Subagent activity is recorded"),
});
export type Fidelity = z.infer<typeof Fidelity>;

/** First line of a session file. */
export const Header = z.object({
  v: z.literal(1),
  harness: z.string(),
  session: z.string().optional().describe("The harness's own session id"),
  model: z.string().optional().describe("What the main agent used last"),
  title: z.string().optional(),
  started: z.string().optional().describe("When the clock was at zero, as an ISO date"),
  fidelity: Fidelity,
});
export type Header = z.infer<typeof Header>;

/**
 * What a shell command is for. Assigned by the core rather than by adapters,
 * so a failing test means the same thing in every harness.
 */
export const ShellClass = z.enum([
  "test",
  "build",
  "lint",
  "format",
  "install",
  "git",
  "run",
  "other",
]);
export type ShellClass = z.infer<typeof ShellClass>;

/** One changed line: added, removed, or unchanged context. */
export const DiffLine = z.object({ op: z.enum(["+", "-", " "]), text: z.string() });
export type DiffLine = z.infer<typeof DiffLine>;

const base = {
  id: z.string(),
  agent: z.string().describe('"main", or a subagent\'s id'),
  parent: z.string().optional().describe("The agent that spawned this one"),
  model: z.string().optional().describe("The model that did it, as the harness names it"),
  t: z.number().nullable().describe("Milliseconds since session start, null without a clock"),
  ms: z.number().optional().describe("How long the action took"),
  ok: z.boolean().optional(),
};

/**
 * One thing that happened in a session.
 *
 * Twelve kinds cover every harness. `think` deliberately has no text field:
 * reasoning must not be representable, let alone stored. Anything an adapter
 * does not recognize becomes `tool`, so nothing is dropped silently.
 */
export const SessionEvent = z.discriminatedUnion("kind", [
  z.strictObject({ ...base, kind: z.literal("prompt"), text: z.string() }),
  z.strictObject({ ...base, kind: z.literal("say"), text: z.string() }),
  z.strictObject({ ...base, kind: z.literal("think") }),
  z.strictObject({
    ...base,
    kind: z.literal("read"),
    path: z.string(),
    lines: z.number().optional(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("search"),
    query: z.string(),
    hits: z.number().optional(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("edit"),
    path: z.string(),
    op: z.enum(["create", "modify", "delete", "rename"]),
    added: z.number(),
    removed: z.number(),
    hunks: z.array(z.array(DiffLine)).optional(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("shell"),
    command: z.string(),
    exit: z.number().optional(),
    tail: z.array(z.string()).optional().describe("Last lines of output"),
    class: ShellClass,
  }),
  z.strictObject({
    ...base,
    kind: z.literal("net"),
    method: z.string(),
    host: z.string(),
    status: z.number().optional(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("agent"),
    op: z.enum(["spawned", "finished"]),
    role: z.string(),
    child: z.string().optional().describe("Id of the agent this event is about"),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("plan"),
    tasks: z.array(z.string()),
    done: z.number(),
    total: z.number(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("gate"),
    op: z.enum(["asked", "granted", "denied"]),
    what: z.string(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("tool"),
    name: z.string(),
    summary: z.string(),
  }),
]);
export type SessionEvent = z.infer<typeof SessionEvent>;
export type EventKind = SessionEvent["kind"];
export type EventOf<K extends EventKind> = Extract<SessionEvent, { kind: K }>;

/** A whole session, as held in memory between stages. */
export interface Session {
  header: Header;
  events: SessionEvent[];
}

/** Serializes a session as JSONL: the header, then one event per line. */
export function formatSession(session: Session): string {
  return [session.header, ...session.events].map((row) => JSON.stringify(row)).join("\n") + "\n";
}

/**
 * Parses and validates a session file.
 * @throws when a line is not valid JSON or does not match the format; the
 * message names the line.
 */
export function parseSession(text: string): Session {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const row = <T>(schema: z.ZodType<T>, index: number): T => {
    try {
      return schema.parse(JSON.parse(lines[index] ?? ""));
    } catch (error) {
      const why = error instanceof z.ZodError ? z.prettifyError(error) : String(error);
      throw new Error(`session line ${index + 1}: ${why}`);
    }
  };
  return {
    header: row(Header, 0),
    events: lines.slice(1).map((_, index) => row(SessionEvent, index + 1)),
  };
}
