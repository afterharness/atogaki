import type { DiffLine } from "@ekonte/schema";

/** Characters of 36 px code that fit the safe area of a vertical frame. */
export const CODE_WIDTH = 34;

/** `3 files`, `1 file`. */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Cuts text at a word boundary and marks the cut. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The last path segment. */
export const fileName = (path: string) => path.split("/").at(-1) || path;

/**
 * Reduces a prompt to what fits on screen: its first meaningful sentences.
 * Code blocks, links, headings, and pasted material below the opening
 * paragraph are left behind, since a viewer needs the ask, not the spec.
 */
export function shortenPrompt(text: string, max = 130): string {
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

const STOP = new Set(
  "about above after again against also been before being below between both could does doing down each from further have having here into itself just like make more most need only other ours please same should some such than that their them then there these they this those through under until very want were what when where which while will with would your implement when ready".split(" "),
);

/** Up to three words to emphasize: ones the session kept coming back to, then long ones. */
export function keywords(text: string, vocabulary: string): string[] {
  const seen = new Set<string>();
  const known = vocabulary.toLowerCase();
  return (text.match(/[\p{L}][\p{L}\p{N}-]{3,}/gu) ?? [])
    .filter((word) => {
      const key = word.toLowerCase();
      if (STOP.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((word, index) => ({ word, index, weight: word.length + (known.includes(word.toLowerCase()) ? 20 : 0) }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .slice(0, 3)
    .sort((a, b) => a.index - b.index)
    .map(({ word }) => word);
}

/** Fits a line to the code width by sliding a window over `focus`. */
export function cropLine(text: string, focus = 0, max = CODE_WIDTH): string {
  if (text.length <= max) return text;
  if (focus < max - 6) return `${text.slice(0, max - 1)}…`;
  const start = Math.min(focus - 8, text.length - max + 1);
  const body = text.slice(start + 1, start + max - 1);
  return `…${body}${start + max - 1 < text.length ? "…" : ""}`;
}

/** Index of the first character where two lines differ. */
function divergence(a: string, b: string): number {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i;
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

/**
 * Picks the lines of an edit worth showing: the hunk that changed most,
 * starting where it gets interesting, without shared indentation, each line
 * cropped around what changed.
 */
export function excerpt(hunks: DiffLine[][], max = 9): DiffLine[] {
  const changed = (hunk: DiffLine[]) => hunk.filter((line) => line.op !== " " && !DULL.test(line.text)).length;
  const best = hunks.reduce<DiffLine[]>((top, hunk) => (changed(hunk) > changed(top) ? hunk : top), hunks[0] ?? []);
  const first = hook(best);
  const from = Math.max(0, first - (best[first - 1]?.op === " " && best[first - 1]?.text.trim() ? 1 : 0));
  const isNew = best.every((line) => line.op === "+");
  const lines = best
    .slice(from)
    // In new code, comments and gaps would crowd out the code itself.
    .filter((line) => !isNew || !COMMENT.test(line.text))
    .map((line) => ({ op: line.op, text: line.text.replace(/\t/g, "  ").trimEnd() }))
    .filter((line, index, all) => line.text !== "" || (index > 0 && all[index - 1]?.text !== ""))
    .slice(0, max);
  while (lines.at(-1)?.text === "") lines.pop();
  const indents = lines.filter((line) => line.text.trim()).map((line) => line.text.search(/\S/));
  const shared = Math.min(...indents, 80);
  const flat = lines.map((line) => ({ op: line.op, text: line.text.slice(shared) }));
  return flat.map((line, index) => {
    const partner = line.op === "+" ? flat.slice(0, index).findLast((other) => other.op === "-") : flat.slice(index).find((other) => other.op === "+");
    const focus = line.op === " " || !partner ? 0 : divergence(line.text, partner.text);
    return { op: line.op, text: cropLine(line.text, focus) };
  });
}

const GOOD = /\bpass(ed|es|ing)?\b|\btests?\b.*\d|\bsuccess|\bsucceeded\b|\bcompiled\b|\bbuilt\b|\bfinished\b|\b(0|no) (errors|problems|issues)\b|\bok\b|^\s*[✓✔]/i;
const BAD = /\berror\b|\w(Error|Exception)\b|\bfail(ed|ure|ures|s|ing)?\b|\bpanic|\bassert|\bexpected\b|\bcannot\b|\bcan't\b|\bnot found\b|\bdenied\b|\bundefined\b|^\s*[×✗✘✕❯]/i;
const DATA = /[{[]"|"[:,]|\\"/;

/**
 * Trims command output to a few lines that fit and that show the result.
 *
 * Agents chain commands, so the output of a test run often has other text
 * around it. Only lines that speak of passing or failing are evidence. For a
 * failed command that says nothing recognizable, its plain lines are kept.
 */
export function outputLines(tail: string[], ok: boolean, max: number): string[] {
  const lines = tail
    .map((line) => line.replace(/\t/g, " ").replace(/[─-╿⎯═]{2,}/g, "").replace(/ {3,}/g, "  ").trim())
    .filter((line) => (line.match(/[\p{L}\p{N}]/gu) ?? []).length >= Math.max(2, line.length * 0.4));
  const plain = [...new Set(lines)].filter((line) => !DATA.test(line));
  const evidence = plain.filter((line) => (ok ? GOOD.test(line) && !BAD.test(line) : BAD.test(line)));
  return (evidence.length > 0 || ok ? evidence : plain).slice(0, max).map((line) => cropLine(line));
}

/** FNV-1a, for a seed that depends only on the session. */
export function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return value >>> 0;
}
