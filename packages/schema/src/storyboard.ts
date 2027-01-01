import { z } from "zod";
import { harnessName } from "./browser.js";
import { DiffLine, ShellClass } from "./event.js";

/** How much video a difficulty score earns. */
export const Tier = z.enum(["spark", "build", "saga", "epic"]);
export type Tier = z.infer<typeof Tier>;

/** Output frame shapes. */
export const Size = z.enum(["16:9", "1:1", "9:16"]);
export type Size = z.infer<typeof Size>;

/** Length presets. */
export const Cut = z.enum(["teaser", "standard", "deep"]);
export type Cut = z.infer<typeof Cut>;

/** What an agent is busy with: finding its way, changing code, seeing whether that worked, or handing it in. */
export const Phase = z.enum(["explore", "change", "verify", "ship"]);
export type Phase = z.infer<typeof Phase>;

/** A file with the lines it gained and lost. */
export const FileChange = z.object({
  path: z.string(),
  added: z.number().min(0),
  removed: z.number().min(0),
  created: z.boolean().optional().describe("The file did not exist before this change"),
});
export type FileChange = z.infer<typeof FileChange>;

/**
 * One thing a subagent did while the film was showing something else. Only an
 * overview of all subagents shows it, as a single line. Lines of edits that
 * were left out count towards the next deed that is kept.
 */
export const Deed = z.object({
  agent: z.string().describe("Id from an earlier spawn step"),
  action: z.enum(["read", "search", "edit", "run", "web", "commit"]),
  text: z.string().describe("The path, query, command, host, or subject"),
  ok: z.boolean().optional().describe("Whether a command succeeded"),
  added: z.number().min(0).optional().describe("Lines gained since the agent's last deed"),
  removed: z.number().min(0).optional(),
});
export type Deed = z.infer<typeof Deed>;

const base = {
  id: z.string(),
  agent: z.string().describe('Who does it: "main", or an id from an earlier spawn step'),
  seconds: z.number().positive().max(10),
  animation: z.string().max(120).optional().describe('The animation that plays it, such as "core/scan", instead of one that is chosen. One that is missing or does not suit the step is passed over'),
  spotlight: z.boolean().optional().describe("The turning point: the camera moves in closer"),
  phase: Phase.optional().describe("What the agent is busy with at this point. Never shown, but the world can react to it"),
  also: z.array(FileChange).max(24).optional().describe("Other files that change meanwhile, without the agent visiting them"),
  meanwhile: z.array(Deed).max(48).optional().describe("What subagents do in the meantime, in order"),
  from: z.array(z.string()).optional().describe("Ids of the events this step was built from"),
};

/**
 * One thing the agent does. `action` decides which animations can play it,
 * and `data` holds everything they may show. Nothing in a step describes or
 * comments on the work: all of it is taken from the transcript.
 */
export const Step = z.discriminatedUnion("action", [
  z.strictObject({
    ...base,
    action: z.literal("prompt"),
    data: z.object({
      text: z.string().max(400),
      commit: z.string().optional().describe("Set when the text is a commit's subject instead of a prompt"),
    }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("read"),
    data: z.object({ paths: z.array(z.string()).min(1).max(12), total: z.number() }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("search"),
    data: z.object({ query: z.string().max(80), hits: z.number().nullable(), paths: z.array(z.string()).max(12) }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("edit"),
    data: z.object({ ...FileChange.shape, lines: z.array(DiffLine).max(48) }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("run"),
    data: z.object({
      command: z.string().max(120),
      class: ShellClass,
      ok: z.boolean(),
      exit: z.number().nullable(),
      output: z.array(z.string()).max(6),
    }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("web"),
    data: z.object({ method: z.string(), host: z.string(), status: z.number().nullable() }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("commit"),
    data: z.object({ subject: z.string().max(100) }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("spawn"),
    data: z.object({ agents: z.array(z.object({ id: z.string(), name: z.string().max(40) })).min(1).max(8) }),
  }),
  z.strictObject({
    ...base,
    action: z.literal("end"),
    data: z.object({ ok: z.boolean(), files: z.number(), added: z.number(), removed: z.number() }),
  }),
]);
export type Step = z.infer<typeof Step>;
export type Action = Step["action"];
export type StepOf<A extends Action> = Extract<Step, { action: A }>;
export const ACTIONS: Action[] = ["prompt", "read", "search", "edit", "run", "web", "commit", "spawn", "end"];

/**
 * A flash of a later moment before the film begins. It names the step that it
 * shows instead of repeating it, so that its words are always those of a step
 * that the film has, and are approved and hidden along with it.
 */
export const ColdOpen = z.strictObject({
  seconds: z.number().min(0.5).max(3),
  step: z.string().describe("Id of the step that it shows. When there is none, it shows the last step"),
  animation: z.string().max(120).optional().describe('The opening that plays, such as "core/power-cut", instead of one that is chosen. One that is missing is passed over'),
});
export type ColdOpen = z.infer<typeof ColdOpen>;

/**
 * The editable cut. Everything the video will show is in here, which is what
 * makes the on-screen text review complete and a re-render independent of the
 * original session.
 */
export const Storyboard = z.object({
  v: z.literal(2),
  title: z.string().max(80).describe("Names the output file; never shown"),
  source: z.object({
    harness: z.string(),
    models: z.array(z.string().max(60)).max(4).optional().describe("The models that did the work, the main agent's first"),
    session: z.string().optional(),
    commit: z.string().optional(),
  }),
  mode: z.enum(["public", "abstract"]),
  score: z.number().min(0).max(100),
  tier: Tier,
  cut: Cut,
  seed: z.number().int(),
  pack: z.string().describe("Supplies the world and the animations"),
  with: z.array(z.string()).optional().describe("More packs whose animations join in"),
  animations: z
    .array(z.string())
    .optional()
    .describe('Which animations may play: ids such as "core/scan" or "core/*", or "!core/scan" to leave one out'),
  theme: z.string().optional().describe("Overrides the pack's own theme"),
  repo: z
    .array(z.object({ path: z.string(), lines: z.number().min(0) }))
    .max(80)
    .optional()
    .describe("Files that are there from the start, whether or not a step touches them"),
  inTurn: z
    .boolean()
    .optional()
    .describe("Plays one step at a time. Otherwise steps of different subagents play side by side, which gets too busy to follow with more than two"),
  open: ColdOpen.optional().describe("Plays before the first step. Without it, the film starts with that step"),
  steps: z.array(Step).min(2).max(160),
});
export type Storyboard = z.infer<typeof Storyboard>;

/**
 * Parses and validates a storyboard, including one edited by hand.
 * @throws with a readable list of problems.
 */
export function parseStoryboard(text: string): Storyboard {
  const value = JSON.parse(text);
  if (value?.v === 1) throw new Error("this storyboard is from an older version of atogaki; run `atogaki plan` again");
  const result = Storyboard.safeParse(value);
  if (!result.success) throw new Error(`invalid storyboard:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/**
 * Every piece of session text the video can show, in order and without
 * repeats, with the step it belongs to. Comes with the credit for the harness
 * and its models, as those can have names of the user's own too.
 */
export function onScreenText(board: Storyboard): { step: string; text: string }[] {
  const found: { step: string; text: string }[] = [];
  const seen = new Set<string>();
  const visit = (step: string, value: unknown): void => {
    if (typeof value === "string") {
      if (value.trim() !== "" && !seen.has(value)) found.push({ step, text: value });
      seen.add(value);
    } else if (typeof value === "object" && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        if (!["op", "class", "id", "agent", "action"].includes(key)) visit(step, item);
      }
    }
  };
  visit("credit", [harnessName(board.source.harness), ...(board.source.models ?? [])]);
  for (const step of board.steps) {
    visit(`${step.id} ${step.action}`, step.data);
    visit(`${step.id} ${step.action}`, step.also);
    visit(`${step.id} meanwhile`, step.meanwhile);
  }
  for (const file of board.repo ?? []) visit("repo", file.path);
  return found;
}
