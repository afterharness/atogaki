import type { Beat, Storyboard, Tone } from "@ekonte/schema";
import { clip, count, fileName } from "./text.js";

type Caption = Beat["caption"];
type Draft = Pick<Beat, "action" | "data">;

/** A file's name, with its folder when the name alone says little. */
function shortFile(path: string): string {
  const name = fileName(path);
  if (!/^(index|main|mod|lib|init|__init__|page|route|types|utils?)\./.test(name)) return name;
  const longer = path.split("/").filter((part) => part !== "src").slice(-2).join("/");
  return longer.length <= 26 ? longer : name;
}

/**
 * Names for files that share one, such as two `scenes.ts`: the first folder
 * in which their paths differ is put in front.
 */
export function fileLabels(paths: string[]): Map<string, string> {
  const labels = new Map<string, string>();
  const unique = [...new Set(paths)];
  for (const path of unique) {
    const twins = unique.filter((other) => other !== path && shortFile(other) === shortFile(path));
    if (twins.length === 0) continue;
    const folder = path.split("/").find((part, at) => twins.some((other) => other.split("/")[at] !== part));
    if (folder && folder !== fileName(path)) labels.set(path, `${folder}/${fileName(path)}`);
  }
  return labels;
}

/** Session totals used by the opening. Everything here is a count, never text. */
export interface Facts {
  /** Failed attempts, over every struggle that ended well. */
  tries: number;
  /** Whether that struggle ended in a pass. */
  fixed: boolean;
  kind: string;
  agents: number;
  files: number;
  added: number;
  removed: number;
  ok: boolean;
}

const CHECKS: Record<string, { subject: string; verb: string; good: string }> = {
  test: { subject: "Tests", verb: "fail", good: "green test run" },
  build: { subject: "The build", verb: "breaks", good: "clean build" },
  lint: { subject: "Lint", verb: "complains", good: "clean lint" },
};

/** The hook: the one number that makes someone stay. */
export function opening(facts: Facts): Extract<Beat, { action: "open" }>["data"] {
  const good = CHECKS[facts.kind]?.good ?? "clean run";
  if (facts.tries > 0 && facts.fixed) {
    return { stamp: "FAILED", line: `${count(facts.tries, "failed try", "failed tries")}. 1 ${good}.`, tone: "bad" };
  }
  if (facts.tries > 0 && !facts.ok) {
    return { stamp: "FAILED", line: `${count(facts.tries, "try", "tries")}. Still red.`, tone: "bad" };
  }
  if (facts.agents > 1) return { stamp: `${facts.agents} AGENTS`, line: "One request.", tone: "plain" };
  if (facts.files > 9) return { stamp: `${facts.files} FILES`, line: "One request.", tone: "plain" };
  if (facts.files === 0) return { stamp: "0 EDITS", line: "Just answers.", tone: "plain" };
  return {
    stamp: facts.removed > 0 ? `+${facts.added} −${facts.removed}` : `+${facts.added}`,
    line: facts.files === 1 ? "One file. One request." : `${facts.files} files. One request.`,
    tone: "good",
  };
}

/**
 * Writes the caption for a beat, in words someone who has never seen the
 * codebase can follow.
 *
 * @param named whether file names and queries may appear. Abstract mode
 * passes false, and what is left is built from counts and outcomes alone.
 * @param labels names for files that would otherwise be confused.
 * @param nth how many beats of this action came before it, so repeats vary.
 */
export function captionFor(beat: Draft, options: { named: boolean; nth: number; title?: string; labels?: Map<string, string> }): Caption {
  const say = (text: string, tone: Tone = "plain"): Caption => ({ text: clip(text, 80), tone });
  const { named, nth } = options;
  switch (beat.action) {
    case "open": {
      const data = beat.data as Extract<Beat, { action: "open" }>["data"];
      return say(data.line, data.tone);
    }
    case "prompt":
      return say("The ask");
    case "read": {
      const { total } = beat.data as Extract<Beat, { action: "read" }>["data"];
      if (nth === 0) return say(total === 1 ? "First, read the code" : `First, read ${total} files`);
      return say(["Back to the code", "One more look", "Reading again"][(nth - 1) % 3] as string);
    }
    case "search": {
      const { query, hits } = beat.data as Extract<Beat, { action: "search" }>["data"];
      if (named && query.length > 0 && query.length <= 24) return say(`Hunting for “${query}”`);
      return say(hits ? `${count(hits, "match", "matches")} to check` : "Searching the code");
    }
    case "edit": {
      const { path, added, removed, fix } = beat.data as Extract<Beat, { action: "edit" }>["data"];
      const lines = added + removed;
      if (fix) return say(lines <= 12 ? `Then: ${count(Math.max(added, removed), "line")}` : "Then: the fix", "good");
      const name = options.labels?.get(path) ?? shortFile(path);
      if (named && name.length <= 30) {
        return say(removed === 0 ? `Building ${name}` : `Reworking ${name}`);
      }
      return say(removed === 0 ? `${count(added, "new line")}` : `${count(lines, "line")} reworked`);
    }
    case "shell": {
      const { class: kind, ok, tries } = beat.data as Extract<Beat, { action: "shell" }>["data"];
      const check = CHECKS[kind] ?? { subject: "It", verb: "breaks", good: "" };
      if (ok) return say(kind === "test" ? "All green" : kind === "build" ? "It builds" : "It works", "good");
      if (nth > 0 && tries === 1) return say(["Red again", "And again", "Still not there"][(nth - 1) % 3] as string, "bad");
      return say(tries > 1 ? `${check.subject} ${check.verb}. ${tries} times.` : `${check.subject} ${check.verb}`, "bad");
    }
    case "net": {
      const { host } = beat.data as Extract<Beat, { action: "net" }>["data"];
      return say(named && host.length <= 28 ? `Asking ${host}` : "Checking the docs");
    }
    case "agents": {
      const { total } = beat.data as Extract<Beat, { action: "agents" }>["data"];
      return say(total === 1 ? "A second pair of eyes" : `${total} agents, side by side`);
    }
    case "payoff": {
      const { ok } = beat.data as Extract<Beat, { action: "payoff" }>["data"];
      if (!ok) return say("To be continued", "bad");
      return say(named && options.title ? options.title : "Done", "good");
    }
  }
}

/** Reads the opening's facts back out of a finished storyboard. */
export function factsOf(board: Storyboard): Facts {
  const facts: Facts = { tries: 0, fixed: false, kind: "", agents: 0, files: 0, added: 0, removed: 0, ok: true };
  for (const beat of board.beats) {
    if (beat.action === "shell" && !beat.data.ok && beat.data.tries > facts.tries) {
      facts.tries = beat.data.tries;
      facts.kind = beat.data.class;
    }
    if (beat.action === "agents") facts.agents = beat.data.total;
    if (beat.action === "edit" && beat.data.fix) facts.fixed = true;
    if (beat.action === "payoff") {
      facts.ok = beat.data.ok;
      facts.files = beat.data.files.length;
      for (const stat of beat.data.stats) {
        if (/^files? changed$/.test(stat.label)) facts.files = stat.value;
        if (/^failures? fixed$/.test(stat.label)) facts.tries = stat.value;
        if (/^lines? added$/.test(stat.label)) facts.added = stat.value;
        if (/^lines? removed$/.test(stat.label)) facts.removed = stat.value;
      }
    }
  }
  facts.fixed ||= facts.ok;
  return facts;
}
