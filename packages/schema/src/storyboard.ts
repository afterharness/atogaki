import { z } from "zod";
import { DiffLine, ShellClass } from "./event.js";

/** How elaborate a scene may be. */
export const Level = z.enum(["quiet", "standard", "rich"]);
export type Level = z.infer<typeof Level>;

/** How much video a difficulty score earns. */
export const Tier = z.enum(["spark", "build", "saga", "epic"]);
export type Tier = z.infer<typeof Tier>;

/** Output frame shapes. */
export const Size = z.enum(["9:16", "1:1", "16:9"]);
export type Size = z.infer<typeof Size>;

/** Length and pacing presets. */
export const Cut = z.enum(["teaser", "standard", "deep"]);
export type Cut = z.infer<typeof Cut>;

/** The emotional color of a line: themes map it to red, green, or ink. */
export const Tone = z.enum(["plain", "bad", "good"]);
export type Tone = z.infer<typeof Tone>;

/** A file with its line counts, used for background edits and payoffs. */
export const FileChange = z.object({
  path: z.string(),
  added: z.number(),
  removed: z.number(),
});
export type FileChange = z.infer<typeof FileChange>;

const base = {
  id: z.string(),
  seconds: z.number().positive().max(20),
  level: Level.describe("Richest scene this beat may use"),
  spotlight: z.boolean().optional().describe("The one beat that plays bigger and slower"),
  caption: z.object({ text: z.string().max(80), tone: Tone }),
  from: z.array(z.string()).optional().describe("Ids of the events this beat was built from"),
};

/**
 * One shot of the video. `action` decides which scenes can play it, and
 * `data` holds everything those scenes may show.
 */
export const Beat = z.discriminatedUnion("action", [
  z.strictObject({
    ...base,
    action: z.literal("open"),
    data: z.object({ stamp: z.string().max(16), line: z.string().max(60), tone: Tone }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("prompt"),
    data: z.object({ text: z.string().max(200), keywords: z.array(z.string()) }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("read"),
    data: z.object({ paths: z.array(z.string()).max(40), total: z.number() }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("search"),
    data: z.object({
      query: z.string().max(60),
      hits: z.number().nullable(),
      paths: z.array(z.string()).max(40),
    }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("edit"),
    data: z.object({
      path: z.string(),
      added: z.number(),
      removed: z.number(),
      lines: z.array(DiffLine).max(14),
      others: z.array(FileChange).max(12),
      fix: z.boolean().describe("This edit came right before a failure turned into a pass"),
    }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("shell"),
    data: z.object({
      command: z.string().max(120),
      class: ShellClass,
      ok: z.boolean(),
      exit: z.number().nullable(),
      tries: z.number().describe("Failed attempts this beat stands for"),
      output: z.array(z.string()).max(10),
    }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("net"),
    data: z.object({ method: z.string(), host: z.string(), status: z.number().nullable() }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("agents"),
    data: z.object({
      lanes: z
        .array(z.object({ name: z.string().max(32), actions: z.number(), ok: z.boolean() }))
        .min(1)
        .max(6),
      total: z.number(),
    }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("payoff"),
    data: z.object({
      ok: z.boolean(),
      stats: z.array(z.object({ label: z.string().max(24), value: z.number() })).max(4),
      files: z.array(FileChange).max(40),
    }),
  }),
]);
export type Beat = z.infer<typeof Beat>;
export type Action = Beat["action"];
export type BeatOf<A extends Action> = Extract<Beat, { action: A }>;

/**
 * The editable cut. Everything the video will show is in here, which is what
 * makes the on-screen text review complete and a re-render independent of the
 * original session.
 */
export const Storyboard = z.object({
  v: z.literal(1),
  title: z.string().max(80),
  source: z.object({
    harness: z.string(),
    session: z.string().optional(),
    commit: z.string().optional(),
  }),
  mode: z.enum(["public", "abstract"]),
  score: z.number().min(0).max(100),
  tier: Tier,
  cut: Cut,
  seed: z.number().int(),
  pack: z.string(),
  theme: z.string().optional().describe("Overrides the pack's own theme"),
  beats: z.array(Beat).min(2).max(12),
});
export type Storyboard = z.infer<typeof Storyboard>;

/**
 * Parses and validates a storyboard, including one edited by hand.
 * @throws with a readable list of problems.
 */
export function parseStoryboard(text: string): Storyboard {
  const result = Storyboard.safeParse(JSON.parse(text));
  if (!result.success) throw new Error(`invalid storyboard:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/** Total running time in seconds. */
export function duration(board: Storyboard): number {
  return board.beats.reduce((sum, beat) => sum + beat.seconds, 0);
}

/**
 * Every piece of text the video can show, in order and without repeats, with
 * the beat it belongs to. Scenes may add fixed words of their own, but
 * anything that came from the session is in this list.
 */
export function onScreenText(board: Storyboard): { beat: string; text: string }[] {
  const found: { beat: string; text: string }[] = [];
  const seen = new Set<string>();
  const visit = (beat: string, value: unknown): void => {
    if (typeof value === "string") {
      if (value.trim() !== "" && !seen.has(value)) found.push({ beat, text: value });
      seen.add(value);
    } else if (typeof value === "object" && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        if (!["op", "tone", "class"].includes(key)) visit(beat, item);
      }
    }
  };
  visit("title", board.title);
  for (const beat of board.beats) {
    visit(`${beat.id} ${beat.action}`, beat.caption);
    visit(`${beat.id} ${beat.action}`, beat.data);
  }
  return found;
}
