import type { DiffLine } from "@atogaki/schema";
import { replaceHunk } from "./util.js";

/** Changes that a script made to one file. */
export interface ScriptPatch {
  path: string;
  hunks: DiffLine[][];
  /** Where in the command the script starts. */
  at: number;
}

interface Token {
  kind: "text" | "name" | "sign";
  value: string;
}

const SCRIPT = /\bpython3?\b[^\n]*<<-?\s*(["']?)([A-Za-z_]\w*)\1[^\n]*\n([\s\S]*?)\n\2(?=\s*(?:\n|$|\)))/g;

const TOKEN = /#[^\n]*|([A-Za-z]{0,2})("""|'''|"|')((?:\\[\s\S]|(?!\2)[\s\S])*)\2|([A-Za-z_]\w*)|(\s+)|([\s\S])/g;

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "\n": "", "\\": "\\", "'": "'", '"': '"' };

/** Reads a Python string, or returns null when its value cannot be known from the source. */
function literal(prefix: string, body: string): string | null {
  if (/[fb]/i.test(prefix)) return null;
  if (/r/i.test(prefix)) return body;
  let known = true;
  const text = body.replace(/\\([\s\S])/g, (whole, char: string) => {
    if (/[xuUN0-7]/.test(char)) known = false;
    return ESCAPES[char] ?? whole;
  });
  return known ? text : null;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  for (const [whole, prefix = "", quote, body = "", name, space] of source.matchAll(TOKEN)) {
    if (space || whole.startsWith("#")) continue;
    const text = quote ? literal(prefix, body) : null;
    // A string that cannot be read becomes a sign, which fits no pattern below.
    tokens.push(quote ? (text === null ? { kind: "sign", value: "?" } : { kind: "text", value: text }) : { kind: name ? "name" : "sign", value: whole });
  }
  return tokens;
}

/**
 * Finds the replacements that a Python script in a shell command made in
 * files. Agents without an edit tool, and many with one, change code this
 * way, and without this a session of patches looks like one of new files.
 *
 * Two forms are understood: `s = open(p).read()` with `s.replace(old, new)`,
 * and a helper called as `edit("path", (old, new), …)`. Only literal strings
 * count. Nothing is guessed: a replacement built in any other way is left out.
 */
export function scriptPatches(command: string): ScriptPatch[] {
  return [...command.matchAll(SCRIPT)].flatMap((script) => {
    const source = script[3] ?? "";
    if (!/\bwrite(_text)?\s*\(/.test(source)) return [];
    const tokens = tokenize(source);
    const known = new Map<string, string>();
    const files = new Map<string, string>();
    const patches = new Map<string, DiffLine[][]>();
    const is = (at: number, value: string) => tokens[at]?.kind !== "text" && tokens[at]?.value === value;
    const text = (at: number) => (tokens[at]?.kind === "text" ? tokens[at].value : tokens[at]?.kind === "name" ? known.get(tokens[at].value) : undefined);
    const note = (path: string, before: string, after: string) => {
      if (before === after || before === "" || !/^[^\s*?]+$/.test(path)) return;
      patches.set(path, [...(patches.get(path) ?? []), replaceHunk(before, after)]);
    };
    /** The file whose text is being changed at the moment. */
    let current: string | undefined;
    for (const [at, token] of tokens.entries()) {
      if (token.kind === "name" && is(at + 1, "=") && !is(at + 2, "=")) {
        const value = tokens[at + 2];
        const ends = !is(at + 3, "+") && !is(at + 3, ".") && !is(at + 3, "%") && tokens[at + 3]?.kind !== "text";
        if (value?.kind === "text" && ends) known.set(token.value, value.value);
        else known.delete(token.value);
        const path = is(at + 2, "open") && is(at + 3, "(") ? text(at + 4) : undefined;
        if (path !== undefined) files.set(token.value, path);
        else if (!(value?.kind === "name" && value.value === token.value)) files.delete(token.value);
      }
      if (token.kind === "name" && files.has(token.value)) current = files.get(token.value);
      if (current && is(at, ".") && is(at + 1, "replace") && is(at + 2, "(") && is(at + 4, ",")) {
        const [before, after] = [text(at + 3), text(at + 5)];
        if (before !== undefined && after !== undefined && (is(at + 6, ")") || is(at + 6, ","))) note(current, before, after);
      }
      const target = tokens[at + 2];
      if (token.kind === "name" && is(at + 1, "(") && target?.kind === "text" && /\.\w+$/.test(target.value) && is(at + 3, ",") && is(at + 4, "(")) {
        for (let depth = 1, next = at + 3; depth > 0 && next < tokens.length; next++) {
          if (depth === 1 && is(next, "(") && is(next + 2, ",") && is(next + 4, ")")) {
            const [before, after] = [text(next + 1), text(next + 3)];
            if (before !== undefined && after !== undefined) note(target.value, before, after);
          }
          depth += is(next, "(") ? 1 : is(next, ")") ? -1 : 0;
        }
      }
    }
    return [...patches].map(([path, hunks]) => ({ path, hunks, at: script.index }));
  });
}
