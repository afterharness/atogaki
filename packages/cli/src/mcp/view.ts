import { basename } from "node:path";
import { openOf, sentencesOf } from "@atogaki/director";
import { detail } from "@atogaki/library";
import { ACTIONS, duration, openedStep, schedule, type Storyboard } from "@atogaki/schema";
import { z } from "zod";
import { isApproved } from "../store.js";

/** A step in brief: what it is about, without its code or output. */
const StepView = z.object({
  id: z.string(),
  start: z.number().describe("Seconds from the start of the video"),
  seconds: z.number(),
  action: z.enum(ACTIONS),
  agent: z.string(),
  text: z.string(),
  sentences: z.array(z.string()).optional().describe("The sentences of a prompt. The first is number 1 for cut_sentences"),
  spotlight: z.boolean().optional(),
  animation: z.string().optional(),
});

/** What the tools tell about a storyboard. */
export const BoardView = z.object({
  project: z.string().describe("Name of the storyboard, for the other tools"),
  version: z.number().describe("Give this as base_version to edit_storyboard"),
  title: z.string(),
  mode: z.enum(["public", "abstract"]).describe("In abstract mode, all code, names, and text are hidden"),
  seconds: z.number(),
  look: z.object({ pack: z.string(), with: z.array(z.string()), theme: z.string().nullable(), animations: z.array(z.string()), open: z.string().describe("The cold open: none, any, or the id of one"), seed: z.number() }),
  approved: z.boolean().describe("Whether the person has approved the text of this version"),
  open: z.object({ seconds: z.number(), step: z.string().describe("Id of the step that it takes its words from, if it has any") }).optional().describe("The cold open, which comes before the first step"),
  steps: z.array(StepView),
  notes: z.array(z.string()).describe("What the person should know"),
});
export type BoardView = z.infer<typeof BoardView>;

/** @param board the storyboard as it may be shown, with its policy applied. */
export async function viewOf(project: string, version: number, board: Storyboard, notes: string[]): Promise<BoardView> {
  const slots = schedule(board);
  return {
    project,
    version,
    title: board.title,
    mode: board.mode,
    seconds: duration(board),
    look: { pack: basename(board.pack), with: (board.with ?? []).map((name) => basename(name)), theme: board.theme ? basename(board.theme) : null, animations: board.animations ?? [], open: openOf(board), seed: board.seed },
    ...(board.open ? { open: { seconds: board.open.seconds, step: openedStep(board).id } } : {}),
    approved: await isApproved(board),
    steps: board.steps.map((step, index) => {
      const sentences = step.action === "prompt" ? sentencesOf(step.data.text).map((text) => text.trim()) : [];
      return {
        id: step.id,
        start: Number((slots[index]?.start ?? 0).toFixed(2)),
        seconds: step.seconds,
        action: step.action,
        agent: step.agent,
        text: detail(step),
        ...(sentences.length > 1 ? { sentences } : {}),
        ...(step.spotlight ? { spotlight: true } : {}),
        ...(step.animation ? { animation: step.animation } : {}),
      };
    }),
    notes,
  };
}

/** The same in lines, for clients that pass on only text. */
export function describe({ project, version, title, mode, seconds, look, approved, open, steps, notes }: BoardView): string {
  const named = [look.pack, ...look.with, ...(look.theme ? [look.theme] : [])].join(" + ");
  return [
    `"${title}": project ${project}, version ${version}, ${seconds} s, ${mode}, ${named}, text ${approved ? "approved" : "not approved"}`,
    ...(open ? [`open  0.0 s  cold open  ${open.seconds} s  plays ${look.open}`] : []),
    ...steps.flatMap((step) => [
      `${step.id}  ${step.start.toFixed(1)} s  ${step.action}  ${step.seconds} s${step.agent === "main" ? "" : `  by ${step.agent}`}${step.spotlight ? "  spotlight" : ""}${step.animation ? `  plays ${step.animation}` : ""}  ${step.sentences ? "" : step.text}`,
      ...(step.sentences ?? []).map((sentence, index) => `      ${index + 1}. ${sentence}`),
    ]),
    ...notes,
  ].join("\n");
}
