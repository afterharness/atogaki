import { posix } from "node:path";
import type { DiffLine, EventOf, SessionEvent, ShellClass } from "@atogaki/schema";
import { scriptPatches } from "./patches.js";
import { countHunks } from "./util.js";

/** One simple command inside a compound line, and the operator before it. */
interface Segment {
  text: string;
  joiner: "" | "&&" | "||" | ";" | "|";
}

/**
 * Splits a shell line into simple commands at `&&`, `||`, `;`, `|`, and
 * newlines, ignoring operators inside quotes, `$(…)`, or subshells.
 *
 * This is not a shell parser. It only has to be right for the plain commands
 * agents run; anything stranger stays in one piece and is classed as `other`.
 */
export function splitCommand(command: string): Segment[] {
  const segments: Segment[] = [];
  let text = "";
  let joiner: Segment["joiner"] = "";
  let quote = "";
  let depth = 0;
  const push = (next: Segment["joiner"]) => {
    if (text.trim() !== "") segments.push({ text: text.trim(), joiner });
    text = "";
    joiner = next;
  };
  for (let i = 0; i < command.length; i++) {
    const char = command[i] as string;
    const pair = command.slice(i, i + 2);
    if (char === "\\" && quote !== "'") {
      text += pair;
      i++;
    } else if (quote !== "") {
      if (char === quote) quote = "";
      text += char;
    } else if (char === "'" || char === '"' || char === "`") {
      quote = char;
      text += char;
    } else if (char === "(" || char === ")") {
      depth = Math.max(0, depth + (char === "(" ? 1 : -1));
      text += char;
    } else if (depth > 0) {
      text += char;
    } else if (pair === "&&" || pair === "||") {
      push(pair);
      i++;
    } else if (char === "|") {
      push("|");
    } else if (char === ";" || char === "\n") {
      push(";");
    } else {
      text += char;
    }
  }
  push("");
  return segments;
}

/** Splits a simple command into words and removes the quotes around them. */
function words(text: string): string[] {
  return (text.match(/(?:[^\s"']+|"(?:\\.|[^"])*"|'[^']*')+/g) ?? []).map((word) =>
    word.replace(/^(["'])([\s\S]*)\1$/, "$2"),
  );
}

const WRAPPERS = /^(npx|bunx|sudo|time|exec|command|env|nice|nohup|(uv|poetry|pipenv|pnpm|yarn|bundle) (run|exec)|npm exec|pnpm dlx)\s+(--?\S+\s+)*/;

/** Removes subshell parens, variable assignments, and runners like `npx`. */
function unwrap(text: string): string {
  // A brace that closes a group stands alone; one at the end of a word belongs to it, as in `src/{a,b}`.
  let current = text.replace(/^[({\s]+/, "").replace(/((^|\s)\}|[)\s])+$/, "");
  for (let previous = ""; previous !== current; ) {
    previous = current;
    current = current.replace(/^[A-Za-z_]\w*=("[^"]*"|'[^']*'|\S*)\s+/, "").replace(WRAPPERS, "");
  }
  return current;
}

/** First match wins, so a script that builds and then tests counts as a test. */
const CLASSES: [ShellClass, RegExp][] = [
  [
    "test",
    /^((npm|pnpm|yarn|bun|deno|cargo|go|dotnet|swift|mix|just|make|gradle|\.\/gradlew|mvn|zig build|rake|composer)( -\S+| --\S+ \S+)* (run )?(test|t|check:test|nextest)\b|(npm|pnpm|yarn|bun) (run )?\S*(test|spec|e2e)\S*|(python3? -m )?(pytest|unittest)\b|vitest|jest|mocha|ava|tap|rspec|phpunit|ctest|tox|nox|playwright test|cypress run|node --test|hyperframes check)\b/,
  ],
  [
    "build",
    /^(tsc|webpack|rollup|esbuild|vite build|next build|turbo( run)? build|cmake|ninja|bazel build|(npm|pnpm|yarn|bun|cargo|go|dotnet|swift|gradle|\.\/gradlew|docker|zig|just) (run )?(build|compile|vet|check|package)|mvn (package|compile|install)|make)(\s|$)/,
  ],
  ["format", /^(prettier|gofmt|black|rustfmt|cargo fmt|ruff format|go fmt|biome format|(npm|pnpm|yarn|bun) (run )?(format|fmt)\S*)\b/],
  ["lint", /^(eslint|ruff|flake8|mypy|pyright|golangci-lint|cargo clippy|clippy|biome|shellcheck|oxlint|(npm|pnpm|yarn|bun) (run )?(lint|typecheck|type-check)\S*)\b/],
  ["install", /^((npm|pnpm|yarn|bun) (i|install|ci|add|remove|uninstall)|pip3? install|uv (add|sync|pip install)|poetry (add|install)|cargo (add|install)|go (get|install|mod)|brew install|apt(-get)? install|bundle install|composer (install|require))\b/],
  ["git", /^(git|gh|glab|hub)\b/],
  ["run", /^(node|deno run|bun run|tsx|ts-node|python3?|ruby|php|go run|cargo run|(npm|pnpm|yarn) (run|start|dev)|docker|\.\/\S+|bash|sh|zsh)(\s|$)/],
];

/**
 * Decides what a command is for. The most telling class in a compound line
 * wins: `npm ci && npm test` is a test run.
 */
export function classify(command: string): ShellClass {
  const parts = splitCommand(stripHeredocs(command)).map((segment) => unwrap(segment.text));
  for (const [name, pattern] of CLASSES) {
    if (parts.some((part) => pattern.test(part))) return name;
  }
  return "other";
}

const FAILURE =
  /(\b[1-9]\d* (tests? )?(failed|failing|failures?|errors?)\b|^\s*(FAIL|FAILED)\b|\berror TS\d+|\berror\[E\d+\]|^Traceback |AssertionError|^npm (ERR!|error)|^--- FAIL)/m;

/**
 * Whether output from a test, build, or lint run reports a failure.
 *
 * Agents often pipe such runs through `tail`, which hides the exit code, so
 * the text is a second witness. Other classes are never judged by output.
 */
export function outputFailed(kind: ShellClass, output: string): boolean {
  return (kind === "test" || kind === "build" || kind === "lint") && FAILURE.test(unquoted(output));
}

/** Drops quoted text on a line: a tool that quotes a failure is not reporting one. */
const unquoted = (output: string) => output.replace(/"[^"\n]*"/g, '""');

/**
 * The simple command that best represents a compound line: the first one of
 * the line's own class. This is what a video shows instead of the whole line.
 */
export function keyCommand(command: string): string {
  const kind = classify(command);
  const parts = splitCommand(stripHeredocs(command)).filter((segment) => segment.joiner !== "|");
  const match = parts.find((segment) => classify(segment.text) === kind && !/^(cd|echo)\b/.test(segment.text));
  return unwrap(match?.text ?? parts[0]?.text ?? command).replace(/\s+\|.*$|\s*&$/g, "").replace(/\s+\d?>&?\d?\S*/g, "").replace(/\s+/g, " ").trim();
}

const HEREDOC = /(?:cat|tee)\s*(>>?)?\s*([^\s<>|&;]+)?\s*<<-?\s*(["']?)([A-Za-z_]\w*)\3([^\n]*)\n([\s\S]*?)\n\4(?=\s*(?:\n|$|\)))|<<-?\s*(["']?)([A-Za-z_]\w*)\7[^\n]*\n[\s\S]*?\n\8(?=\s*(?:\n|$|\)))/g;

/** Drops heredoc bodies so their content is never mistaken for commands. */
function stripHeredocs(command: string): string {
  return command.replace(HEREDOC, " ");
}

/** Whether tests report success, even when the line they ran in exited badly. */
export function outputPassed(kind: ShellClass, output: string): boolean {
  return kind === "test" && /\b[1-9]\d* (tests? )?pass(ed|ing)?\b|\btest result: ok\b/.test(output) && !FAILURE.test(unquoted(output));
}

/** A file written straight from a command with `cat > path <<EOF`. */
export interface HeredocWrite {
  path: string;
  append: boolean;
  lines: string[];
  /** Written after a `git commit` in the same command, so it belongs to later work. */
  late?: boolean;
}

/** The folder a command is in after its `cd`s, relative to where it started. */
function folder(before: string): string {
  let dir = "";
  for (const cd of before.matchAll(/(?:^|[\n;&(])\s*cd\s+([^\s;&|)]+)/g)) {
    dir = posix.isAbsolute(cd[1] as string) ? (cd[1] as string) : posix.join(dir, cd[1] as string);
  }
  return dir;
}

/** Finds files a command wrote through heredocs, following any leading `cd`. */
export function heredocWrites(command: string): HeredocWrite[] {
  const writes: HeredocWrite[] = [];
  for (const match of command.matchAll(HEREDOC)) {
    const target = match[1] ? match[2] : /^\s*>>?\s*([^\s<>|&;]+)/.exec(match[5] ?? "")?.[1];
    if (!target || target.includes("$") || target.startsWith("/dev/")) continue;
    const before = stripHeredocs(command.slice(0, match.index));
    const dir = folder(before);
    writes.push({
      path: posix.isAbsolute(target) ? target : posix.join(dir, target),
      append: match[1] === ">>",
      lines: (match[6] ?? "").split("\n"),
      ...(/\bgit commit\b/.test(before) ? { late: true } : {}),
    });
  }
  return writes;
}

const READERS = new Set(["cat", "head", "tail", "less", "more", "bat", "nl", "wc", "jq", "file", "stat"]);
const SEARCHERS = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd", "ls", "tree"]);
const QUIET = new Set(["cd", "echo", "printf", "pwd", "true", "sort", "uniq", "sleep", "set"]);

/** Writes `src/{a,b}.ts` out as `src/a.ts` and `src/b.ts`, as the shell does. */
function expandBraces(path: string): string[] {
  const match = /^([^{]*)\{([^{}]*,[^{}]*)\}(.*)$/.exec(path);
  if (!match) return [path];
  return (match[2] as string).split(",").flatMap((choice) => expandBraces(`${match[1]}${choice}${match[3]}`));
}

/** The part of a command that identifies it as looking rather than doing. */
type Look =
  | { kind: "read"; paths: string[] }
  | { kind: "search"; query: string }
  | { kind: "net"; method: string; host: string };

function looks(text: string): Look | "quiet" | null {
  if (/(^|[^0-9&])>{1,2}\s*(?!&|\/dev\/null)/.test(text)) return null;
  const [name = "", ...rest] = words(unwrap(text));
  const args = rest.filter((word) => !word.startsWith("-") && !/^\d*>/.test(word));
  if (QUIET.has(name)) return "quiet";
  if (name === "curl" || name === "wget") {
    const host = /https?:\/\/([^\s/"'?#$]+)/.exec(text)?.[1];
    const method = /(?:-X|--request)[ =]?([A-Z]+)/.exec(text)?.[1] ?? (/\s(-d|--data\S*|-F)\s/.test(text) ? "POST" : "GET");
    return host ? { kind: "net", method, host } : null;
  }
  if (READERS.has(name)) {
    const paths = args.filter((word) => /[./]/.test(word) && !/^[\d.]+$/.test(word));
    return paths.length > 0 ? { kind: "read", paths } : null;
  }
  if (name === "sed") {
    if (rest.some((word) => /^-[a-zA-Z]*i/.test(word)) || !rest.includes("-n")) return null;
    const paths = args.slice(1);
    return paths.length > 0 ? { kind: "read", paths } : null;
  }
  if (SEARCHERS.has(name)) {
    if (name === "find" && /-(exec|delete)\b/.test(text)) return null;
    const named = /-i?name\s+(["']?)([^"'\s]+)\1/.exec(text)?.[2];
    return { kind: "search", query: named ?? args[0] ?? "." };
  }
  return null;
}

/**
 * Turns shell events that only look at things into `read`, `search`, and `net`
 * events, and heredoc writes and scripted replacements into `edit` events.
 *
 * Agents do much of their reading with `sed`, `cat`, and `grep`. Without this
 * step a session that studied fifty files would appear to have read none. A
 * command is converted only when every part of it is a known look; a mixed
 * command keeps its shell event.
 *
 * @param written paths written earlier in the session; new ones are added, so
 * the first write to a path counts as creating it and later ones as edits.
 */
export function refineShell(event: EventOf<"shell">, written: Set<string>): SessionEvent[] {
  const { command, exit: _exit, tail, class: _class, kind: _kind, ok, ...base } = event;
  const late: SessionEvent[] = [];
  const edits: SessionEvent[] = [];
  for (const [index, write] of heredocWrites(command).entries()) {
    const op = write.append || written.has(write.path) ? "modify" : "create";
    written.add(write.path);
    const hunk = write.lines.map((text): DiffLine => ({ op: "+", text }));
    (write.late ? late : edits).push({
      ...base,
      id: `${event.id}.w${index + 1}`,
      kind: "edit",
      path: write.path,
      op,
      added: hunk.length,
      removed: 0,
      hunks: [hunk],
    });
  }

  // A script that crashed may not have written anything.
  const crashed = tail?.some((line) => line.startsWith("Traceback ")) ?? false;
  for (const [index, patch] of (crashed ? [] : scriptPatches(command)).entries()) {
    const before = stripHeredocs(command.slice(0, patch.at));
    const path = posix.isAbsolute(patch.path) ? patch.path : posix.join(folder(before), patch.path);
    written.add(path);
    (/\bgit commit\b/.test(before) ? late : edits).push({ ...base, id: `${event.id}.p${index + 1}`, kind: "edit", path, op: "modify", ...countHunks(patch.hunks), hunks: patch.hunks });
  }

  const bare = stripHeredocs(command).trim();
  const rest = edits.length + late.length > 0 ? { ...event, command: bare } : event;
  const segments = splitCommand(bare);
  const found: Look[] = [];
  let dir = "";
  for (const segment of segments) {
    if (segment.joiner === "|") continue;
    const look = looks(segment.text);
    if (look === null) return [...edits, rest, ...late];
    const target = /^[({\s]*cd\s+(["']?)([^"'\s;&|)]+)\1/.exec(segment.text)?.[2];
    if (target) dir = posix.isAbsolute(target) ? target : posix.join(dir, target);
    if (look === "quiet") continue;
    if (look.kind === "read") look.paths = look.paths.flatMap(expandBraces).filter((path) => !/[*?$[]/.test(path)).map((path) => (posix.isAbsolute(path) || path.startsWith("~") ? path : posix.join(dir, path)));
    found.push(look);
  }
  if (found.length === 0) return edits.length + late.length > 0 ? [...edits, ...late] : [rest];
  const events = found.flatMap((look): SessionEvent[] => {
    if (look.kind === "net") return [{ ...base, ...look, id: "" }];
    if (look.kind === "search") return [{ ...base, id: "", kind: "search", query: look.query }];
    return look.paths.map((path) => ({ ...base, id: "", kind: "read", path }));
  });
  return [...edits, ...events.map((row, index) => ({ ...row, id: `${event.id}.${index + 1}` })), ...late];
}
