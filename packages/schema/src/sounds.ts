import { z } from "zod";
import { ACTIONS, type Action } from "./storyboard.js";

const hertz = z.number().min(20).max(18000);
const share = z.number().min(0).max(1);

/** One wave or noise burst. A voice is a few of these on top of each other. */
export const Layer = z.strictObject({
  wave: z.enum(["sine", "triangle", "square", "saw", "noise"]),
  hz: hertz.default(440).describe("Pitch at the start; noise has none"),
  to: hertz.optional().describe("Pitch at the end, reached by an even glide"),
  at: z.number().min(0).max(4).default(0).describe("Seconds after the voice starts"),
  attack: z.number().min(0).max(4).default(0.001).describe("Seconds until it is at full level"),
  hold: z.number().min(0).max(10).default(0).describe("Seconds at full level; a stretched cue sets this itself"),
  decay: z.number().min(0.001).max(6).default(0.05).describe("Seconds until it can no longer be heard"),
  gain: share.default(0.5),
  tremolo: z.strictObject({ hz: z.number().min(0.05).max(80), depth: share }).optional().describe("Moves the level up and down"),
  filter: z
    .strictObject({ kind: z.enum(["low", "high", "band"]), hz: hertz, to: hertz.optional(), q: z.number().min(0.1).max(30).default(0.7) })
    .optional(),
});
export type Layer = z.infer<typeof Layer>;

/** A moment cut out of a recording. */
export const Take = z.strictObject({
  file: z.string().describe("An npm path or a path inside the pack, as for fonts"),
  from: z.number().min(0).max(600).default(0).describe("Second at which it starts"),
  seconds: z.number().min(0.005).max(10).describe("Its length"),
  speed: z.number().min(0.25).max(4).default(1).describe("Lower is slower and deeper"),
});
export type Take = z.infer<typeof Take>;

/** A sound that can be played many times without being the same twice. */
export const Voice = z.strictObject({
  layers: z.array(Layer).max(8).default([]),
  takes: z.array(Take).max(32).default([]).describe("Recordings of the same thing, all brought to the same level. Every hit plays another one"),
  vary: z.strictObject({ pitch: share.default(0), gain: share.default(0) }).optional().describe("How far each hit may be off, as a share"),
  room: share.default(0).describe("How much of it echoes in the room"),
});
export type Voice = z.infer<typeof Voice>;

/**
 * When a sound plays during a step. A cue plays once at `from`, unless
 * `follow` names something in the step to play along with. All times are
 * shares of the step, like the `p` that animations draw by.
 */
export const Cue = z.strictObject({
  voice: z.union([z.string(), z.array(z.string()).min(1)]).describe("A voice, or several that take turns"),
  when: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())])).optional().describe("Values the step's data must have; a list allows any of its values"),
  spotlight: z.boolean().optional().describe("Only for the turning point, or only for all other steps"),
  from: share.default(0),
  to: share.default(1),
  follow: z
    .enum(["text", "paths", "also", "output", "agents", "files", "pace"])
    .optional()
    .describe("text: the typing of the prompt, command, query, or code. paths: each file visited. also: other files that change. output: each line. agents: each one that starts. files: every file so far. pace: an even beat, for as long as the cue lasts"),
  pace: z.number().min(0.1).max(10).default(0.8).describe("Seconds between two beats of `follow: pace`, stretched a little to come out even"),
  into: share.default(0).describe("How far into each path, agent, or whatever it follows the voice starts"),
  stretch: z.boolean().default(false).describe("Hold the voice from `from` to `to`, or for as long as each path takes"),
  every: z.number().min(0.02).max(2).default(0.06).describe("Least seconds between two hits of this cue"),
  space: z.string().optional().describe("Voice for spaces in followed text"),
  enter: z.string().optional().describe("Voice for the end of a line in followed text"),
  erase: z.string().optional().describe("Voice for a removed line in followed text"),
  climb: z.array(z.number().min(-48).max(48)).min(1).optional().describe("Semitones for one hit after another, starting over at the end"),
  gain: z.number().min(0).max(4).default(1),
  pan: z.number().min(-1).max(1).default(0).describe("−1 is left, 1 is right"),
});
export type Cue = z.infer<typeof Cue>;

/**
 * How a pack sounds. Voices are made from this description when a film is
 * composed: synthesized, cut from recordings, or both. It holds no code.
 */
export const Sounds = z
  .strictObject({
    bed: z.strictObject({ voice: z.string(), gain: z.number().min(0).max(4).default(1) }).optional().describe("Plays under the whole film"),
    voices: z.record(z.string(), Voice),
    cues: z.partialRecord(z.enum(ACTIONS as [Action, ...Action[]]), z.array(Cue)),
    openings: z.record(z.string(), z.array(Cue)).optional().describe("Cues for cold opens, by the name of the opening. Conditions are about the step that it shows"),
  })
  .superRefine(({ bed, voices, cues, openings }, context) => {
    const used = [...Object.values(cues), ...Object.values(openings ?? {})].flat().flatMap((cue) => [cue.voice, cue.space, cue.enter, cue.erase].flat());
    for (const name of new Set([bed?.voice, ...used])) {
      if (name !== undefined && !Object.hasOwn(voices, name)) context.addIssue({ code: "custom", message: `there is no voice "${name}"` });
    }
    for (const [name, voice] of Object.entries(voices)) {
      if (voice.layers.length + voice.takes.length === 0) context.addIssue({ code: "custom", message: `the voice "${name}" has no layers and no takes` });
    }
  });
export type Sounds = z.infer<typeof Sounds>;

/**
 * Validates a pack's sounds and fills in what they leave out.
 * @throws with a readable list of problems.
 */
export function parseSounds(text: string): Sounds {
  const result = Sounds.safeParse(JSON.parse(text));
  if (!result.success) throw new Error(`invalid sounds:\n${z.prettifyError(result.error)}`);
  return result.data;
}
