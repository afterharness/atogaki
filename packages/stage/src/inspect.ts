import type { Brush } from "./scene.js";

const problems = new Set<string>();
let strict = false;

function print(problem: string): void {
  if (problems.has(problem)) return;
  problems.add(problem);
  console.error(`atogaki: ${problem}`);
}

/** Reports a problem once, as an error in the page, which is where pack tests look for them. */
export function report(problem: string): void {
  if (strict) print(problem);
}

/**
 * Reports that a pack's code threw an error, in every film. The renderer says
 * nothing of errors thrown while it asks for a frame.
 */
export const reportFailure = (name: string, error: unknown): void => print(`${name} failed: ${error instanceof Error ? error.message : String(error)}`);

/**
 * Turns on reporting for a pack test. Also watches for hidden text that is
 * drawn as letters: a font may not have the block it consists of.
 */
export function inspect(on: boolean, g?: Brush): void {
  strict = on;
  if (!on || !g) return;
  const fillText = g.fillText.bind(g);
  g.fillText = (text, ...rest) => {
    if (text.includes("█")) report("hidden text is drawn with fillText; use write, or a helper such as tag, terminal, or diff");
    fillText(text, ...rest);
  };
}
