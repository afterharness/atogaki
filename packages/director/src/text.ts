import { cropChange, cropLine, type DiffLine } from "@ekonte/schema";

/** Longest code line that is kept. An editor wraps it, and a small panel crops it further. */
export const CODE_WIDTH = 160;

/** Most lines of code in one step. A whole function or patch usually fits. */
export const CODE_LINES = 36;

/** Cuts text at a word boundary and marks the cut. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * Reduces a prompt to what fits on screen: its first meaningful sentences.
 * Code blocks, links, headings, and pasted material below the opening
 * paragraph are left behind, since the opening is the request and the rest is detail.
 */
export function shortenPrompt(text: string, max = 220): string {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*`_]{1,3}(\S[^*`]*?)[*`_]{1,3}/g, "$1");
  const paragraphs = plain
    .split(/\n\s*\n|\n(?=\s*[-*#>|])/)
    .map((part) => part.replace(/^\s*(#+|>|[-*])\s*/, "").replace(/\s+/g, " ").trim())
    .filter((part) => /[\p{L}\p{N}]{2}/u.test(part));
  const opening = paragraphs.find((part) => part.split(" ").length >= 3) ?? paragraphs[0] ?? "";
  const sentences = opening.match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?](?=\S)[^.!?]*)*[.!?]*/g) ?? [opening];
  let short = "";
  for (const sentence of sentences) {
    if (short !== "" && short.length + sentence.length > max) break;
    short += sentence;
  }
  return clip(short.trim(), max);
}

const DULL = /^\s*(import\b|from\b|use\b|#include|package\b|\/\/|\/\*|\*|#(?!\[)|"""|'''|<!--|[{}()[\];,]*\s*$)/;

const COMMENT = /^\s*(\/\/|\/\*|\*(?=[\s/]|$)|#(?![!\[])\s|<!--|$)/;

const FUNCTION = /^\s*(export |default |pub(\(\w+\))? |public |private |static |async )*(function\b|fn |func |def |class |impl )|^\s*(export )?const \w+ = (async )?(\(|\w+ =>)/;

/** Where a block of new code gets interesting: its first function, or failing that its first line of substance. */
function hook(lines: DiffLine[]): number {
  const solid = lines.findIndex((line) => line.op !== " " && !DULL.test(line.text));
  if (lines.some((line) => line.op === "-") || lines.length < 15) return solid;
  const named = lines.findIndex((line) => line.op === "+" && FUNCTION.test(line.text));
  return named >= 0 ? named : solid;
}

const indent = (line: DiffLine) => line.text.search(/\S/);

/** Whether a line only closes what came before it, or goes on with it. */
const CLOSES = /^\s*([)}\]>]|end\b|else\b|elif\b|catch\b|except\b|finally\b)/;

/** Positions at which a new piece of code starts, at the given depth or above. */
function starts(lines: DiffLine[], depth: number): number[] {
  return lines.flatMap((line, index) => (line.text.trim() && indent(line) <= depth && !CLOSES.test(line.text) ? [index] : []));
}

/**
 * Cuts code down to `max` lines without breaking off in the middle of
 * something: as many whole functions as fit, starting at `from`. If the one
 * there is too long by itself, the next one that fits takes its place. Code
 * that is a single long piece ends between two of its inner parts.
 */
function whole(lines: DiffLine[], from: number, max: number): DiffLine[] {
  const rest = lines.slice(from);
  if (rest.length <= max) return rest;
  const depths = [...new Set(rest.filter((line) => line.text.trim()).map(indent))].sort((a, b) => a - b);
  for (const depth of depths) {
    const edges = [...starts(rest, depth), rest.length];
    for (const [nth, start] of edges.slice(0, -1).entries()) {
      // Deeper parts only make sense below the line that opens them.
      if (depth !== depths[0] && nth > 0) break;
      const end = edges.findLast((edge) => edge - start <= max && edge > start);
      if (end !== undefined && end - start >= 5) return rest.slice(start, end);
    }
  }
  return rest.slice(0, max);
}

/**
 * Picks the code of an edit worth showing, in one readable piece.
 *
 * New code gives whole functions, from where it gets interesting, without
 * its comments. A patch gives the hunk that changed most with its context,
 * and the other hunks around it as far as there is room. Shared indentation
 * goes, and only extreme lines are cropped.
 */
export function excerpt(hunks: DiffLine[][], max = CODE_LINES): DiffLine[] {
  const changed = (hunk: DiffLine[]) => hunk.filter((line) => line.op !== " " && !DULL.test(line.text)).length;
  const tidy = (hunk: DiffLine[]) => {
    const isNew = hunk.every((line) => line.op === "+");
    const lines = hunk
      // In new code, comments would crowd out the code itself.
      .filter((line) => !isNew || !COMMENT.test(line.text))
      .map((line) => ({ op: line.op, text: line.text.replace(/\t/g, "  ").trimEnd() }))
      .filter((line, index, all) => line.text !== "" || (index > 0 && all[index - 1]?.text !== ""));
    while (lines.at(-1)?.text === "") lines.pop();
    return lines;
  };
  const all = hunks.map(tidy);
  const at = all.reduce((top, hunk, index) => (changed(hunk) > changed(all[top] ?? []) ? index : top), 0);
  const best = all[at] ?? [];
  // A short patch is shown from its first line, a long one from where it gets interesting.
  let lines = best.length <= max && best.some((line) => line.op !== "+") ? best : whole(best, Math.max(0, hook(best)), max);
  if (lines === best) {
    for (const [near, after] of [[at + 1, true], [at - 1, false]] as const) {
      const other = all[near];
      if (!other || changed(other) === 0 || lines.length + other.length + 1 > max) continue;
      const gap: DiffLine = { op: " ", text: "" };
      lines = after ? [...lines, gap, ...other] : [...other, gap, ...lines];
    }
  }
  const shared = Math.min(...lines.filter((line) => line.text.trim()).map(indent), 80);
  return cropChange(lines.map((line) => ({ op: line.op, text: line.text.slice(shared) })), CODE_WIDTH);
}

const GOOD = /\bpass(ed|es|ing)?\b|\btests?\b.*\d|\bsuccess|\bsucceeded\b|\bcompiled\b|\bbuilt\b|\bfinished\b|\b(0|no) (errors|problems|issues)\b|\bok\b|^\s*[✓✔]/i;
const BAD = /\berror\b|\w(Error|Exception)\b|\bfail(ed|ure|ures|s|ing)?\b|\bpanic|\bassert|\bexpected\b|\bcannot\b|\bcan't\b|\bnot found\b|\bdenied\b|\bundefined\b|^\s*[×✗✘✕❯]/i;
/** A test runner's own summary, the best evidence there is. */
const SUMMARY = /^\s*(tests?|test files|test result|ran|=+)\b.*\d|^\s*\d+ (tests? )?(passed|failed|passing|failing)\b|^\s*(FAIL|--- FAIL)\b|AssertionError|\berror (TS|\[?E)\d+/i;
const NOTE = /\bwarn(ing)?\b/i;
const DATA = /[{[]"|"[:,]|\\"/;

/**
 * Trims command output to a few lines that fit and that show the result.
 *
 * Agents chain commands, so the output of a test run often has other text
 * around it. Only lines that speak of passing or failing are evidence. For a
 * failed command that says nothing recognizable, its plain lines are kept.
 *
 * @param mixed whether several commands ran at once. Then only summaries are
 * shown, since any other line may belong to a command that is not.
 */
export function outputLines(tail: string[], ok: boolean, max: number, mixed = false): string[] {
  const lines = tail
    .map((line) => line.replace(/\t/g, " ").replace(/[─-╿⎯═]{2,}/g, "").replace(/ {3,}/g, "  ").trim())
    .filter((line) => (line.match(/[\p{L}\p{N}]/gu) ?? []).length >= Math.max(2, line.length * 0.4));
  const plain = [...new Set(lines)].filter((line) => !DATA.test(line));
  const evidence = plain.filter((line) => (ok ? GOOD.test(line) && !BAD.test(line) && !NOTE.test(line) : BAD.test(line)));
  const best = evidence.filter((line) => SUMMARY.test(line));
  if (mixed) return best.slice(0, max).map((line) => cropLine(line));
  return (best.length > 0 ? best : evidence.length > 0 || ok ? evidence : plain).slice(0, max).map((line) => cropLine(line));
}

/** FNV-1a, for a seed that depends only on the session. */
export function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return value >>> 0;
}
