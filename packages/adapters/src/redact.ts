import type { Session } from "@atogaki/schema";

/** What redaction should treat as private beyond the built-in patterns. */
export interface RedactOptions {
  /** Literal names, paths, or phrases that must never appear, any letter case. */
  blocklist?: string[];
  /** The user's home directory; replaced by `~`. */
  home?: string;
}

/** Replaces each line of a multi-line secret, so line counts never change. */
const perLine = (label: string) => (match: string) => match.replace(/[^\n]+/g, label);

/**
 * Built-in patterns, applied in order. Specific shapes come first so that the
 * placeholder says what was removed; the generic assignment rule comes last.
 */
const PATTERNS: [RegExp, string | ((match: string, ...groups: string[]) => string)][] = [
  [/-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)[A-Z ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g, perLine("[secret]")],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'`]*:[^\s@"'`]+@[^\s"'`)]*/gi, "[connection string]"],
  [/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqps?|mssql):\/\/[^\s"'`)]+/gi, "[connection string]"],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, "[token]"],
  [/\b(?:AKIA|ASIA|AROA|AIDA)[A-Z0-9]{16}\b/g, "[key]"],
  [/\bAIza[\w-]{30,}/g, "[key]"],
  [/\b(?:gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abeprs]-[\w-]{10,}|npm_\w{30,}|hf_\w{20,}|dop_v1_\w{20,}|SG\.[\w-]{16,}\.[\w-]{16,})/g, "[token]"],
  [/\b(?:sk|pk|rk|whsec)[-_][\w-]{16,}/g, "[key]"],
  [/\b((?:proxy-)?authorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)[^\s"']+/gi, (_match, head) => `${head}[token]`],
  [/\b(bearer\s+)[\w.~+/=-]{12,}/gi, (_match, head) => `${head}[token]`],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi, "[email]"],
  [/\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2})\b/g, "[private host]"],
  [/\b(?:[\w-]+\.)+(?:internal|corp|intranet|lan|private)\b(?!\()/gi, "[private host]"],
  [
    /\b((?:[\w-]*[_-])?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|client[_-]?secret)["']?\s*(?:=|:)\s*)(["'`])([^"'`\n]{4,})\2/gi,
    (_match, head, quote) => `${head}${quote}[secret]${quote}`,
  ],
  [
    /\b([A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?)[A-Z0-9_]*=)(?!\[)([^\s"'`$]{4,})/g,
    (_match, head) => `${head}[secret]`,
  ],
  [/(--?(?:password|passwd|token|secret|api-key)[= ])(?!\[)([^\s-][^\s]*)/gi, (_match, head) => `${head}[secret]`],
];

/** Shannon entropy in bits per character. */
function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) bits -= (count / text.length) * Math.log2(count / text.length);
  return bits;
}

/**
 * Catches keys with no known shape: long unbroken runs that mix cases and
 * digits and switch between them far more often than words do. Commit hashes
 * and UUIDs are single-case and pass; so do paths and camelCase identifiers.
 */
function redactRandom(text: string): string {
  return text.replace(/[A-Za-z0-9+/_=-]{24,}/g, (run) => {
    const mixed = /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run);
    const kinds = run.replace(/[a-z]/g, "a").replace(/[A-Z]/g, "A").replace(/\d/g, "0");
    const switches = kinds.replace(/(.)\1+/g, "$1").length - 1;
    return mixed && switches / run.length > 0.36 && entropy(run) > 4 ? "[secret]" : run;
  });
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Patterns for the names of a blocklist, the longest first, as one may be a part of another. */
function blockedPatterns(blocklist: string[] = []): RegExp[] {
  return blocklist
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 1)
    .sort((a, b) => b.length - a.length)
    .map((entry) => {
      const edge = (char: string | undefined) => (/\w/.test(char ?? "") ? "(?<![A-Za-z0-9])" : "");
      const tail = /\w$/.test(entry) ? "(?![A-Za-z0-9])" : "";
      return new RegExp(edge(entry[0]) + escape(entry) + tail, "gi");
    });
}

/** What redaction leaves in place of text. */
const PLACEHOLDER = /\[(?:name|email|key|token|secret|private host|connection string)\]/g;

/**
 * Whether a text still has a name of the blocklist in it. Names can be added
 * after a text was redacted. The words that redaction itself put there do not
 * count, even if one of them is on the list.
 */
export function hasBlockedName(text: string, blocklist: string[]): boolean {
  const own = text.replace(PLACEHOLDER, " ");
  return blockedPatterns(blocklist).some((pattern) => pattern.test(own));
}

/**
 * Builds a function that removes secrets and private names from text.
 *
 * Line breaks are always preserved, so output and diffs keep their shape.
 */
export function redactor(options: RedactOptions = {}): (text: string) => string {
  const blocked = blockedPatterns(options.blocklist);
  const home = options.home ? new RegExp(`${escape(options.home)}(?=/|\\b|$)`, "g") : null;
  return (text) => {
    let clean = text;
    for (const pattern of blocked) clean = clean.replace(pattern, "[name]");
    if (home) clean = clean.replace(home, "~");
    clean = clean.replace(/(?:\/Users|\/home)\/[A-Za-z0-9._-]+|[A-Z]:\\Users\\[A-Za-z0-9._ -]+/g, "~");
    clean = clean.replace(/-(?:Users|home)-[A-Za-z0-9._]+/g, "-~");
    for (const [pattern, replacement] of PATTERNS) {
      clean = clean.replace(pattern, replacement as string);
    }
    return redactRandom(clean);
  };
}

/** Fields that are part of the format rather than content. */
const STRUCTURAL = new Set(["id", "kind", "agent", "parent", "child", "class", "op", "harness", "session"]);

/** Redacts an array of lines as one text, so secrets that span lines are caught. */
function redactLines(lines: string[], clean: (text: string) => string): string[] {
  const joined = clean(lines.map((line) => line.replace(/\n/g, " ")).join("\n")).split("\n");
  return joined.length === lines.length ? joined : lines.map(() => "[secret]");
}

function walk(value: unknown, clean: (text: string) => string): unknown {
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item === "string")) return redactLines(value, clean);
    if (value.every((item) => typeof item === "object" && item !== null && "op" in item && "text" in item)) {
      const texts = redactLines(value.map((item) => String(item.text)), clean);
      return value.map((item, index) => ({ ...item, text: texts[index] }));
    }
    return value.map((item) => walk(item, clean));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        STRUCTURAL.has(key) && typeof item === "string" ? item : walk(item, clean),
      ]),
    );
  }
  return value;
}

/**
 * Redacts every piece of content in a session. Runs before anything is
 * written to disk; nothing downstream ever sees the original.
 */
export function redactSession(session: Session, options: RedactOptions = {}): Session {
  return walk(session, redactor(options)) as Session;
}
