import { HARNESSES, Phase, type DiffLine, type Step, type Storyboard } from "@atogaki/schema";
import { hiddenEdit } from "./pace.js";

/** Stands for hidden text. The stage draws a sign for each of them. */
export const BLOCK = "█";

/** A repeatable stream of numbers in [0, 1), independent of the content it hides. */
function stream(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What the id of an animation looks like, with the scope that the name of its pack may have. */
const ANIMATION = /^(@[\w.-]+\/)?[\w.-]+\/[\w.-]+$/;

/** Ids for steps without any text in them. Those that are only a number stay, as they decide which animations are chosen. */
function plainIds(steps: Step[]): string[] {
  const taken = new Set(steps.map(({ id }) => id).filter((id) => /^s\d{1,6}$/.test(id)));
  const kept = new Set<string>();
  return steps.map(({ id }, index) => {
    if (taken.has(id) && !kept.has(id)) {
      kept.add(id);
      return id;
    }
    let number = index + 1;
    while (taken.has(`s${number}`)) number++;
    taken.add(`s${number}`);
    kept.add(`s${number}`);
    return `s${number}`;
  });
}

/**
 * Removes every piece of content from a storyboard and keeps its shape:
 * counts, file types, outcomes, and pacing.
 *
 * It rebuilds rather than filters. Every string in the result is a block, a
 * file extension, or a word from a fixed list, so nothing typed into the
 * storyboard by a person or a model can pass through. Block lengths come
 * from the seed, not from the text they replace. A file keeps one name
 * throughout, and files that shared a folder still do. Ids stay if they are
 * only a number, and a step can still name its animation, which is never shown. A known harness is
 * still named, but models are not: some have names their owners gave them.
 */
export function toAbstract(board: Storyboard): Storyboard {
  const random = stream(board.seed);
  const word = (min = 2, max = 9) => BLOCK.repeat(min + Math.floor(random() * (max - min + 1)));
  const words = (n: number) => Array.from({ length: n }, () => word()).join(" ");
  const folders = new Map<string, string>();
  const paths = new Map<string, string>();
  const taken = new Set<string>();
  const agents = new Map([["main", "main"]]);

  const path = (original: string): string => {
    const known = paths.get(original);
    if (known) return known;
    const dir = original.slice(0, Math.max(0, original.lastIndexOf("/")));
    if (!folders.has(dir)) folders.set(dir, BLOCK.repeat(3 + folders.size));
    const extension = /\.[a-z]{1,5}$/.exec(original)?.[0] ?? "";
    const make = (longest: number) => `${folders.get(dir)}/${word(4, longest)}${extension}`;
    let hidden = make(10);
    for (let tries = 0; taken.has(hidden); tries++) hidden = make(10 + tries);
    taken.add(hidden);
    paths.set(original, hidden);
    return hidden;
  };
  const code = (line: DiffLine): DiffLine => ({
    op: line.op,
    text: "  ".repeat(Math.floor(random() * 3)) + words(1 + Math.floor(random() * 4)).slice(0, 40).trimEnd(),
  });
  const agent = (id: string) => agents.get(id) ?? "main";

  const hide = (step: Step): Pick<Step, "action" | "data"> => {
    switch (step.action) {
      case "prompt":
        return { action: "prompt", data: { text: words(12), ...(step.data.commit ? { commit: word(7, 7) } : {}) } };
      case "read":
        return { action: "read", data: { paths: step.data.paths.map(path), total: step.data.total } };
      case "search":
        return { action: "search", data: { query: word(5, 12), hits: step.data.hits, paths: step.data.paths.map(path) } };
      case "edit":
        return { action: "edit", data: { ...step.data, path: path(step.data.path), lines: step.data.lines.slice(0, 14).map(code) } };
      case "run":
        return { action: "run", data: { ...step.data, command: step.data.class, output: [] } };
      case "web":
        return { action: "web", data: { method: /^[A-Z]{3,7}$/.test(step.data.method) ? step.data.method : "GET", host: word(6, 12), status: step.data.status } };
      case "commit":
        return { action: "commit", data: { subject: words(4) } };
      case "spawn": {
        const hidden = step.data.agents.map(({ id }) => {
          if (!agents.has(id)) agents.set(id, `a${agents.size}`);
          return { id: agent(id), name: `agent ${agent(id).slice(1)}` };
        });
        return { action: "spawn", data: { agents: hidden } };
      }
      case "end":
        return { action: "end", data: step.data };
    }
  };

  const ids = plainIds(board.steps);
  const steps = board.steps.map((step, index) => {
    const { animation, spotlight, phase, also, meanwhile } = step;
    // There is no code to read, so a long edit needs less time for it.
    const seconds = step.action === "edit" && board.mode === "public" ? Math.min(step.seconds, Math.round(hiddenEdit(step.data, spotlight === true) * 100) / 100) : step.seconds;
    return {
      id: ids[index],
      ...hide(step),
      agent: agent(step.agent),
      seconds,
      ...(animation && ANIMATION.test(animation) ? { animation } : {}),
      ...(spotlight ? { spotlight } : {}),
      ...(phase && Phase.options.includes(phase) ? { phase } : {}),
      ...(also ? { also: also.map((file) => ({ ...file, path: path(file.path) })) } : {}),
      ...(meanwhile ? { meanwhile: meanwhile.map((deed) => ({ ...deed, agent: agent(deed.agent), text: deed.action === "read" || deed.action === "edit" ? path(deed.text) : words(3) })) } : {}),
    } as Step;
  });
  const { open, ...rest } = board;
  // The moment is known by the new id of its step, as the old one may be text.
  const moment = ids[board.steps.findIndex(({ id }) => id === open?.step)] ?? (ids.at(-1) as string);
  const opening = open && { open: { seconds: open.seconds, step: moment, ...(open.animation && ANIMATION.test(open.animation) ? { animation: open.animation } : {}) } };
  const repo = board.repo?.map((file) => ({ ...file, path: path(file.path) }));
  return { ...rest, ...opening, ...(repo ? { repo } : {}), mode: "abstract", title: "A coding session", source: { harness: board.source.harness in HARNESSES ? board.source.harness : "agent" }, steps };
}
