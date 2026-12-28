import type { Beat, DiffLine, Storyboard } from "@ekonte/schema";
import { captionFor, factsOf, opening } from "./captions.js";
import { beatKey } from "./direct.js";

/** Stands for hidden text. Scenes draw it as a solid bar. */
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

/** Stat names the director itself writes; anything else is not shown. */
const LABELS = new Set(["files changed", "lines added", "lines removed", "failures fixed", "agents", "minutes", "tool calls"]);

/**
 * Removes every piece of content from a storyboard and keeps its shape:
 * counts, file types, outcomes, and pacing.
 *
 * It rebuilds rather than filters. Every string in the result is a block, a
 * file extension, or a phrase from the director's own list, so nothing typed
 * into the storyboard by a person or a model can pass through. Block lengths
 * come from the seed, not from the text they replace.
 */
export function toAbstract(board: Storyboard): Storyboard {
  const random = stream(board.seed);
  const word = (min = 2, max = 9) => BLOCK.repeat(min + Math.floor(random() * (max - min + 1)));
  const words = (n: number) => Array.from({ length: n }, () => word()).join(" ");
  const path = (original: string) => `${word(4, 10)}${/\.[a-z]{1,5}$/.exec(original)?.[0] ?? ""}`;
  const code = (line: DiffLine): DiffLine => ({
    op: line.op,
    text: "  ".repeat(Math.floor(random() * 3)) + words(1 + Math.floor(random() * 3)).slice(0, 26),
  });

  const hide = (beat: Beat): Beat => {
    switch (beat.action) {
      case "open":
        return { ...beat, data: opening(factsOf(board)) };
      case "prompt":
        return { ...beat, data: { text: words(8), keywords: [] } };
      case "read":
        return { ...beat, data: { paths: beat.data.paths.map(path), total: beat.data.total } };
      case "search":
        return { ...beat, data: { query: word(5, 12), hits: beat.data.hits, paths: beat.data.paths.map(path) } };
      case "edit": {
        const others = beat.data.others.map((file) => ({ ...file, path: path(file.path) }));
        return { ...beat, data: { ...beat.data, path: path(beat.data.path), lines: beat.data.lines.map(code), others } };
      }
      case "shell": {
        const output = beat.data.output.map(() => words(2 + Math.floor(random() * 2)).slice(0, 28));
        return { ...beat, data: { ...beat.data, command: beat.data.class, output } };
      }
      case "net": {
        const method = /^[A-Z]{3,7}$/.test(beat.data.method) ? beat.data.method : "GET";
        return { ...beat, data: { method, host: word(6, 12), status: beat.data.status } };
      }
      case "agents": {
        const lanes = beat.data.lanes.map((lane, index) => ({ ...lane, name: `Agent ${index + 1}` }));
        return { ...beat, data: { ...beat.data, lanes } };
      }
      case "payoff":
        return {
          ...beat,
          data: {
            ok: beat.data.ok,
            stats: beat.data.stats.filter((stat) => LABELS.has(stat.label)),
            files: beat.data.files.map((file) => ({ ...file, path: path(file.path) })),
          },
        };
    }
  };

  const seen = new Map<string, number>();
  const beats = board.beats.map((beat, index) => {
    const { id: _id, from: _from, ...hidden } = hide(beat);
    const key = beatKey(beat);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    return { ...hidden, id: `b${index + 1}`, caption: captionFor(hidden, { named: false, nth }) } as Beat;
  });
  return { ...board, mode: "abstract", title: "A coding session", source: { harness: board.source.harness }, beats };
}
