import { duration, type Step, type StepOf, type Storyboard } from "@atogaki/schema";
import { LONGEST } from "./direct.js";
import { momentOf, withOpen } from "./open.js";
import { CHECKS } from "./scope.js";

/**
 * One change to a storyboard. Steps go by their ids. There are only changes
 * that leave things out, or that concern timing and looks: none can put words
 * into a film that the session does not have.
 */
export type Edit =
  /** `keepFailure` allows it to remove what fixed a failure that stays. */
  | { kind: "remove_step"; step: string; keepFailure?: boolean | undefined }
  | { kind: "set_seconds"; step: string; seconds: number }
  /** Makes this step the only turning point, or leaves the film without one. */
  | { kind: "set_spotlight"; step: string | null }
  /** Names the animation of a step, or leaves the choice to Atogaki again. */
  | { kind: "set_animation"; step: string; animation: string | null }
  /** Removes whole sentences from a prompt, by their numbers in `sentencesOf`, from 1. */
  | { kind: "cut_sentences"; step: string; sentences: number[] }
  /** Parts that are left out stay as they are. No theme means the pack's own, and an empty list means none. `open` is "any", the id of an opening, or "none". */
  | { kind: "set_look"; pack?: string | undefined; theme?: string | null | undefined; with?: string[] | undefined; animations?: string[] | undefined; seed?: number | undefined; open?: string | undefined };

/**
 * Splits a text into its sentences, which joined together are the text again.
 * A mark that a small letter follows does not end one, as in "e.g. this".
 */
export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?…]["'”’)\]]*\s+)(?=[^\s\p{Ll}])/u);

/** @throws when there is no such step, or its id does not say which one is meant. */
function find(steps: Step[], id: string): Step {
  const [step, ...more] = steps.filter((item) => item.id === id);
  if (!step) throw new Error(`there is no step ${id}`);
  if (more.length > 0) throw new Error(`${more.length + 1} steps are called ${id}; give each an id of its own in the storyboard file first`);
  return step;
}

/**
 * For every failed check that passes later on: the edit that turned it around,
 * going by what the storyboard shows. That is the turning point if it lies
 * between the two, and else the last edit before the pass.
 */
function fixes(steps: Step[]): { failure: StepOf<"run">; fix: StepOf<"edit"> }[] {
  return steps.flatMap((failure, at) => {
    if (failure.action !== "run" || failure.data.ok || !CHECKS.has(failure.data.class)) return [];
    const later = steps.slice(at + 1);
    const pass = later.findIndex((step) => step.action === "run" && step.data.ok && step.data.class === failure.data.class && step.agent === failure.agent);
    const edits = later.slice(0, Math.max(0, pass)).filter((step): step is StepOf<"edit"> => step.action === "edit" && step.agent === failure.agent);
    const fix = edits.find((step) => step.spotlight) ?? edits.at(-1);
    return fix ? [{ failure, fix }] : [];
  });
}

/** Takes out what subagents did in the background, if the film no longer shows how they were started. */
function dropStrangers(steps: Step[]): Step[] {
  const known = new Set<string>();
  return steps.map((step) => {
    if (step.action === "spawn") for (const { id } of step.data.agents) known.add(id);
    if (!step.meanwhile?.some(({ agent }) => !known.has(agent))) return step;
    const { meanwhile, ...rest } = step;
    const kept = meanwhile.filter(({ agent }) => known.has(agent));
    return { ...rest, ...(kept.length > 0 ? { meanwhile: kept } : {}) } as Step;
  });
}

function setLook(board: Storyboard, { pack, theme, with: joining, animations, seed, open }: Extract<Edit, { kind: "set_look" }>): Storyboard {
  const next = { ...board, ...(pack === undefined ? {} : { pack }), ...(seed === undefined ? {} : { seed }) };
  if (theme === null) delete next.theme;
  else if (theme !== undefined) next.theme = theme;
  if (joining?.length === 0) delete next.with;
  else if (joining) next.with = joining;
  if (animations?.length === 0) delete next.animations;
  else if (animations) next.animations = animations;
  return open === undefined ? next : withOpen(next, open);
}

function cutSentences(step: Step, numbers: number[]): Step {
  if (step.action !== "prompt") throw new Error(`only prompts can lose sentences, and ${step.id} is a ${step.action} step`);
  const sentences = sentencesOf(step.data.text);
  const missing = numbers.find((number) => sentences[number - 1] === undefined);
  if (missing !== undefined) throw new Error(`${step.id} has no sentence ${missing}; it has ${sentences.length}`);
  const text = sentences.filter((_, index) => !numbers.includes(index + 1)).join("").trim();
  if (!text) throw new Error(`a prompt has to keep at least one sentence, and ${step.id} would lose all`);
  return { ...step, data: { ...step.data, text } };
}

/**
 * Applies changes to a storyboard, all of them or none.
 *
 * What a film may not become is judged by the result, so the order of the
 * changes makes no difference to that. The first and the last step always
 * stay, subagents need the step that started them, and a failure needs the
 * edit that fixed it. A storyboard that was too long already may still be
 * changed, as long as it gets no longer.
 *
 * @throws saying which rule is in the way, without quoting the storyboard.
 */
export function applyEdits(board: Storyboard, edits: Edit[]): Storyboard {
  let next = board;
  const replace = (id: string, change: (step: Step) => Step) => {
    const step = find(next.steps, id);
    next = { ...next, steps: next.steps.map((item) => (item === step ? change(step) : item)) };
  };
  const cut = new Set<string>();
  const excused = new Set<string>();
  for (const edit of edits) {
    switch (edit.kind) {
      case "remove_step": {
        const step = find(next.steps, edit.step);
        if (step === next.steps[0] || step === next.steps.at(-1)) throw new Error(`${step.id} is the ${step === next.steps[0] ? "first" : "last"} step, which always stays`);
        if (edit.keepFailure) excused.add(step.id);
        next = { ...next, steps: next.steps.filter((item) => item !== step) };
        break;
      }
      case "set_seconds":
        if (!(edit.seconds > 0 && edit.seconds <= 10)) throw new Error(`a step takes more than 0 and at most 10 seconds, not ${edit.seconds}`);
        replace(edit.step, (step) => ({ ...step, seconds: edit.seconds }));
        break;
      case "set_spotlight":
        if (edit.step !== null) find(next.steps, edit.step);
        next = { ...next, steps: next.steps.map(({ spotlight: _, ...step }) => ({ ...step, ...(step.id === edit.step ? { spotlight: true } : {}) }) as Step) };
        break;
      case "set_animation":
        replace(edit.step, ({ animation: _, ...step }) => ({ ...step, ...(edit.animation === null ? {} : { animation: edit.animation }) }) as Step);
        break;
      case "cut_sentences":
        // The numbers would mean other sentences the second time.
        if (cut.has(edit.step)) throw new Error(`name all sentences of ${edit.step} to cut in one edit`);
        cut.add(edit.step);
        replace(edit.step, (step) => cutSentences(step, edit.sentences));
        break;
      case "set_look":
        next = setLook(next, edit);
    }
  }
  const stays = (id: string) => next.steps.some((step) => step.id === id);
  for (const step of board.steps) {
    if (step.action !== "spawn" || stays(step.id)) continue;
    const orphan = next.steps.find(({ agent }) => step.data.agents.some(({ id }) => id === agent));
    if (orphan) throw new Error(`${step.id} starts the subagent of ${orphan.id}, so remove the steps of that agent too, or keep ${step.id}`);
  }
  for (const { failure, fix } of fixes(board.steps)) {
    if (stays(failure.id) && !stays(fix.id) && !excused.has(fix.id)) throw new Error(`${fix.id} fixed the failure in ${failure.id}, which would now seem to pass by itself; remove ${failure.id} too, or keep ${fix.id}`);
  }
  next = { ...next, steps: dropStrangers(next.steps) };
  // A cold open whose moment is gone shows the best one that is left.
  if (next.open && !stays(next.open.step)) next = { ...next, open: { ...next.open, step: momentOf(next.steps).id } };
  const seconds = duration(next);
  if (seconds > LONGEST && seconds > duration(board)) throw new Error(`the video would take ${seconds} seconds, and ${LONGEST} is the most`);
  return next;
}
