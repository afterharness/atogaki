/** Escapes session text for HTML and draws hidden text as solid bars. */
export function text(value: string | number): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/█+/g, (run) => `<i class="bar" style="width:${run.length}ch"></i>`);
}

/** Joins the results of a map, for building lists of markup. */
export const each = <T>(items: readonly T[], markup: (item: T, index: number) => string) => items.map(markup).join("");

/**
 * Wraps each character in a span so a timeline can type it out. Hidden bars
 * count as one character.
 */
export function letters(value: string): string {
  const parts = value.match(/█+|\s+|[^\s█]+/g) ?? [];
  return parts
    .map((part) => {
      if (part.startsWith("█")) return `<span class="ch">${text(part)}</span>`;
      if (/^\s/.test(part)) return part;
      return `<span class="word">${each([...part], (char) => `<span class="ch">${text(char)}</span>`)}</span>`;
    })
    .join("");
}

/** The end of a path that fits in `max` characters. */
export function shortPath(path: string, max = 32): string {
  if (path.length <= max) return path;
  const parts = path.split("/");
  let short = parts.pop() ?? path;
  while (parts.length > 0 && short.length + (parts.at(-1)?.length ?? 0) + 3 <= max) short = `${parts.pop()}/${short}`;
  return short.length > max - 2 ? `…${short.slice(-(max - 1))}` : `…/${short}`;
}

/** `1 file`, `3 files`. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
