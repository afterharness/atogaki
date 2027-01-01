import { classify, keyCommand, splitCommand } from "@atogaki/adapters";
import type { EventOf, ShellClass } from "@atogaki/schema";

/** Commands that tell whether the work is right. */
export const CHECKS = new Set<ShellClass>(["test", "build", "lint"]);

/** Files that say how a check runs, and not what it looks at. */
const SETTINGS = /\.(json|toml|ya?ml|ini|cfg|config\.\w+|xml|lock|log)$/i;

/** Where output is often sent, which is not part of what is checked either. */
const TEMPORARY = /^(\/private)?\/(tmp|var)\//;

/** The path that an argument names, `""` for the whole project, or null when it is not a path. */
function pathOf(word: string): string | null {
  const bare = word.replace(/["']/g, "");
  if (bare.startsWith("-") || /:\/\/|[=$<>]/.test(bare) || SETTINGS.test(bare) || TEMPORARY.test(bare)) return null;
  // One test in a file, as in `a.py::test_b`, is a smaller part of that file. A line number is not part of the name.
  const path = bare.replace(/:\d+(:\d+)?$/, "").replace(/::/g, "/").replace(/\/?[^/]*[*?[{].*$/, "").replace(/(^|\/)\.\.\.$/, "").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  if (/^\.?$/.test(path)) return /[./*]/.test(bare) ? "" : null;
  return bare.includes("/") || /\w\.[a-z]\w*$/i.test(path) ? path : null;
}

/** Scopes by event, as planning a film asks for each of them several times, and a long command takes a while to take apart. */
const known = new WeakMap<object, string[]>();

/**
 * The files and folders that a check was limited to, going by its arguments.
 * An empty list stands for everything, and also for a limit that is not a
 * path, such as the name of a test, since that cannot be told from any other word.
 */
export function scopeOf(event: Pick<EventOf<"shell">, "command" | "class">): string[] {
  const scope = known.get(event) ?? findScope(event);
  known.set(event, scope);
  return scope;
}

function findScope({ command, class: kind }: Pick<EventOf<"shell">, "command" | "class">): string[] {
  if (!CHECKS.has(kind)) return [];
  const runs = splitCommand(command).filter((part) => part.joiner !== "|" && classify(part.text) === kind);
  const scopes = runs.map((part) => keyCommand(part.text).split(" ").slice(1).flatMap((word) => pathOf(word) ?? []));
  // One run of everything makes up for any limits of the others.
  return scopes.some((paths) => paths.length === 0 || paths.includes("")) ? [] : [...new Set(scopes.flat())];
}

/**
 * Whether a check with the scope `wide` also looked at all of `narrow`.
 * Agents name the same file from different folders, so a path also matches
 * the end of a longer one.
 */
export function covers(wide: string[], narrow: string[]): boolean {
  const within = (path: string, folder: string) => `/${path}/`.includes(`/${folder}/`) || `/${folder}`.endsWith(`/${path}`);
  return wide.length === 0 || (narrow.length > 0 && narrow.every((path) => wide.some((folder) => within(path, folder))));
}
