import { createReadStream } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { DiffLine } from "@atogaki/schema";

/** Loosely typed JSON, for walking formats that other projects own. */
export type Json = Record<string, any>;

export const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Yields each JSON object in a JSONL file and skips lines that do not parse. */
export async function* readJsonl(path: string): AsyncGenerator<Json> {
  const lines = createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity });
  for await (const line of lines) {
    try {
      const row: unknown = JSON.parse(line);
      if (isObject(row)) yield row;
    } catch {
      // A live session can end in half a line.
    }
  }
}

/** One replacement as a hunk: lines shared at both ends become context. */
export function replaceHunk(before: string, after: string): DiffLine[] {
  const old = toLines("-", before);
  const next = toLines("+", after);
  const same = (a: DiffLine | undefined, b: DiffLine | undefined) => a !== undefined && a.text === b?.text;
  let head = 0;
  while (same(old[head], next[head])) head++;
  let tail = 0;
  while (tail < Math.min(old.length, next.length) - head && same(old.at(-1 - tail), next.at(-1 - tail))) tail++;
  const context = (lines: DiffLine[]) => lines.map((line): DiffLine => ({ op: " ", text: line.text }));
  return [
    ...context(old.slice(0, head)),
    ...old.slice(head, old.length - tail),
    ...next.slice(head, next.length - tail),
    ...context(old.slice(old.length - tail)),
  ];
}

/** Whether any row of a JSONL file has this type. Stops at the first one. */
export async function hasRow(path: string, type: string): Promise<boolean> {
  for await (const row of readJsonl(path)) if (row.type === type) return true;
  return false;
}

/** Reads the start and end of a file, so listing never loads whole sessions. */
export async function peek(path: string, bytes = 65536): Promise<{ head: Json[]; tail: Json[] }> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const chunk = async (position: number) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(bytes), 0, bytes, position);
      return parseLines(buffer.toString("utf8", 0, bytesRead));
    };
    const head = await chunk(0);
    return { head, tail: size > bytes ? await chunk(size - bytes) : head };
  } finally {
    await file.close();
  }
}

function parseLines(text: string): Json[] {
  return text.split("\n").flatMap((line) => {
    try {
      const row: unknown = JSON.parse(line);
      return isObject(row) ? [row] : [];
    } catch {
      return [];
    }
  });
}

/** Every `.jsonl` under a directory with its change time; empty if missing. */
export async function findJsonl(root: string): Promise<{ path: string; updated: number }[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"));
  const found = await Promise.all(
    files.map(async (entry) => {
      const path = join(entry.parentPath, entry.name);
      const info = await stat(path).catch(() => null);
      return info ? [{ path, updated: info.mtimeMs }] : [];
    }),
  );
  return found.flat().sort((a, b) => b.updated - a.updated);
}

/** Counts lines the way an editor does: a trailing newline adds none. */
export function countLines(text: string): number {
  return text === "" ? 0 : text.replace(/\n$/, "").split("\n").length;
}

export function toLines(op: DiffLine["op"], text: string): DiffLine[] {
  return text === "" ? [] : text.replace(/\n$/, "").split("\n").map((line) => ({ op, text: line }));
}

/** Added and removed counts over a set of hunks. */
export function countHunks(hunks: DiffLine[][]): { added: number; removed: number } {
  const lines = hunks.flat();
  return {
    added: lines.filter((line) => line.op === "+").length,
    removed: lines.filter((line) => line.op === "-").length,
  };
}

/** Reads prefixed diff lines, ignoring headers and "no newline" markers. */
export function parseDiffLines(lines: string[]): DiffLine[] {
  return lines.flatMap((line): DiffLine[] => {
    const op = line[0];
    if (op === "+" || op === "-" || op === " ") return [{ op, text: line.slice(1) }];
    return line === "" ? [{ op: " ", text: "" }] : [];
  });
}

/** Splits a unified diff into hunks. */
export function parseUnified(diff: string): DiffLine[][] {
  return diff
    .replace(/\n$/, "")
    .split(/^@@.*$/m)
    .slice(1)
    .map((hunk) => parseDiffLines(hunk.replace(/^\n/, "").replace(/\n$/, "").split("\n")));
}

/** One file touched by an `apply_patch` style patch. */
export interface PatchFile {
  path: string;
  op: "create" | "modify" | "delete";
  hunks: DiffLine[][];
}

/** Parses the `*** Begin Patch` format that Codex and OpenCode share. */
export function parsePatch(patch: string): PatchFile[] {
  const files: PatchFile[] = [];
  const ops = { Add: "create", Update: "modify", Delete: "delete" } as const;
  for (const line of patch.split("\n")) {
    const head = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    const file = files.at(-1);
    if (head) {
      const op = ops[head[1] as keyof typeof ops];
      files.push({ path: (head[2] as string).trim(), op, hunks: op === "create" ? [[]] : [] });
    } else if (line.startsWith("***") || !file) {
      continue;
    } else if (line.startsWith("@@")) {
      file.hunks.push([]);
    } else {
      if (file.hunks.length === 0) file.hunks.push([]);
      file.hunks.at(-1)?.push(...parseDiffLines([line]));
    }
  }
  return files;
}

/** The host of a URL, or the text itself when it is not one. */
export function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : url.slice(0, 60);
}

/** A one-line description of an unrecognized tool call, from its arguments. */
export function summarize(input: unknown): string {
  if (typeof input === "string") return firstLine(input);
  if (!isObject(input)) return "";
  const preferred = ["description", "title", "query", "path", "file_path", "url", "name"];
  const values = [...preferred.map((key) => input[key]), ...Object.values(input)];
  return firstLine(String(values.find((value) => typeof value === "string" && value !== "") ?? ""));
}

const firstLine = (text: string) => (text.trim().split("\n")[0] ?? "").slice(0, 120);

/** Milliseconds from an ISO string or epoch number, or null. */
export function millis(value: unknown): number | null {
  const time = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}
