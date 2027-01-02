import { leadOf, openedStep, schedule, seedsOf, type Cue, type Sounds, type Step, type Slot, type Storyboard } from "@atogaki/schema";
import { clamp, createRng, lineWeight, pieces, type Rng } from "@atogaki/stage";

/** One sound at one moment. */
export interface Hit {
  /** Seconds from the start of the film. */
  at: number;
  voice: string;
  gain: number;
  pan: number;
  /** Semitones away from the voice's own pitch. */
  shift: number;
  /** Seconds to hold it, for sounds that last as long as something on screen. */
  hold?: number;
}

/** Something to play along with, at a share of the cue's time. */
interface Beat {
  k: number;
  kind: "key" | "space" | "enter" | "erase";
  /** Share of the cue's time that it lasts. */
  span: number;
}

/** When each piece of a text appears, as it is typed or streams in. */
function typing(text: string, from: number, size: number): Beat[] {
  let shown = 0;
  return pieces(text).map((piece) => {
    shown += piece.length;
    return { k: from + (size * shown) / text.length, kind: /^\s/.test(piece) ? "space" : "key", span: 0 };
  });
}

/** The typing in a step: the same text that is on screen, at the same pace. */
function textBeats(step: Step): Beat[] {
  if (step.action === "edit") {
    const { lines } = step.data;
    const total = lines.reduce((sum, line) => sum + lineWeight(line), 0);
    let done = 0;
    return lines.flatMap((line): Beat[] => {
      const [from, size] = [done, total ? lineWeight(line) / total : 0];
      done += size;
      if (line.op === " ") return [];
      if (line.op === "-") return [{ k: from + size / 2, kind: "erase", span: 0 }];
      return [...typing(line.text, from, size), { k: from + size, kind: "enter", span: 0 }];
    });
  }
  const text = step.action === "prompt" ? step.data.text : step.action === "run" ? step.data.command : step.action === "search" ? step.data.query : step.action === "commit" ? step.data.subject : "";
  return text ? [...typing(text, 0, 1), { k: 1, kind: "enter", span: 0 }] : [];
}

const evenly = (count: number): Beat[] => Array.from({ length: count }, (_, index) => ({ k: index / count, kind: "key", span: 1 / count }));

/** What a cue follows. Without anything to follow, it plays once. */
function beats(cue: Cue, step: Step, known: number, length: number): Beat[] {
  switch (cue.follow) {
    case undefined:
      return [{ k: 0, kind: "key", span: 1 }];
    case "text": {
      const found = textBeats(step);
      // The transcript has no text for this edit, but on screen there is still writing.
      return found.length === 0 && step.action === "edit" ? evenly(60) : found;
    }
    case "paths":
      return evenly(step.action === "read" || step.action === "search" ? step.data.paths.length : step.action === "edit" ? 1 : 0);
    case "also":
      return evenly(step.also?.length ?? 0);
    case "output":
      return evenly(step.action === "run" ? step.data.output.length : 0);
    case "agents":
      return evenly(step.action === "spawn" ? step.data.agents.length : 0);
    case "files":
      return evenly(known);
    case "pace":
      return evenly(Math.max(1, Math.floor(length / cue.pace + 0.001)));
  }
}

/** Whether a cue is meant for this step. */
function fits(cue: Cue, step: Step): boolean {
  const data = step.data as Record<string, unknown>;
  if (cue.spotlight !== undefined && cue.spotlight !== (step.spotlight ?? false)) return false;
  return Object.entries(cue.when ?? {}).every(([key, value]) => (Array.isArray(value) ? value.includes(String(data[key])) : data[key] === value));
}

/** Picks a voice other than the last one, so that no two hits in a row are alike. */
function turn(voices: string | string[], rng: Rng, last: string | undefined): string {
  if (typeof voices === "string") return voices;
  const others = voices.filter((voice) => voice !== last);
  return rng.pick(others.length > 0 ? others : voices);
}

/** The sounds of one cue, during the time from `start` to `end`. */
function play(cue: Cue, step: Step, { start, end }: Slot, known: number, rng: Rng): Hit[] {
  const from = start + (end - start) * cue.from;
  const length = Math.max(0, end - start) * Math.max(0, cue.to - cue.from);
  const found: Hit[] = [];
  let free = -1;
  let last: string | undefined;
  for (const { k, kind, span } of beats(cue, step, known, length)) {
    const at = from + length * clamp(k + span * cue.into);
    const special = kind === "key" ? undefined : cue[kind];
    // The end of a line is always heard; the keys around it make room.
    if (at < free && kind !== "enter") continue;
    const voice = special ?? turn(cue.voice, rng, last);
    if (kind === "enter" && special === undefined) continue;
    if (special === undefined) last = voice;
    const shift = cue.climb ? (cue.climb[found.length % cue.climb.length] as number) : 0;
    found.push({ at, voice, gain: cue.gain, pan: cue.pan, shift, ...(cue.stretch ? { hold: length * span * (1 - cue.into) } : {}) });
    free = at + cue.every * rng.between(0.75, 1.7);
  }
  return found;
}

/**
 * The sounds of a cold open, by the name it has in its pack. They come from
 * that pack, also when the rest of the film sounds like another one.
 */
export function openingHits(board: Storyboard, sounds: Sounds, name: string): Hit[] {
  const step = openedStep(board);
  const slot = { start: 0, end: leadOf(board) };
  const cues = sounds.openings && Object.hasOwn(sounds.openings, name) ? (sounds.openings[name] as Cue[]) : [];
  return cues.flatMap((cue, nth) => (fits(cue, step) ? play(cue, step, slot, 0, createRng(board.seed, 1302, nth, 77)) : [])).sort((a, b) => a.at - b.at);
}

/**
 * Works out every sound of a film from the same storyboard the picture is
 * drawn from, so the two are in step without the page being involved.
 *
 * The choices depend only on the storyboard's seed. Hits that come faster
 * than a cue allows are thinned out with an uneven gap, because evenly spaced
 * keystrokes sound like a machine. What is heard during a cold open is not
 * among them; see `openingHits`.
 */
export function hits(board: Storyboard, sounds: Sounds): Hit[] {
  const slots = schedule(board);
  const seeds = seedsOf(board.steps);
  const known = new Set((board.repo ?? []).map((file) => file.path));
  const list = board.steps.flatMap((step, index) => {
    const visited = step.action === "read" || step.action === "search" ? step.data.paths : step.action === "edit" ? [step.data.path] : [];
    for (const path of [...visited, ...(step.also ?? []).map((file) => file.path)]) known.add(path);
    return (sounds.cues[step.action] ?? []).flatMap((cue, nth): Hit[] => {
      if (!fits(cue, step)) return [];
      return play(cue, step, slots[index] as Slot, known.size, createRng(board.seed, seeds[index] as number, nth, 77));
    });
  });
  return list.sort((a, b) => a.at - b.at);
}
