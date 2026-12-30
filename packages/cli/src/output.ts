import type { SessionRef } from "@atogaki/adapters";
import type { ImportResult } from "@atogaki/library";
import type { LocalPack } from "@atogaki/packs";
import type { PackCheck } from "@atogaki/render";
import type { PackListing, Storyboard } from "@atogaki/schema";
import { plain } from "./plain.js";

/** A published pack, and whether this computer has it already. */
export interface FoundPack {
  pack: PackListing;
  have: LocalPack["from"] | undefined;
}

/** A video that was just written. */
export interface Rendered {
  file: string;
  /** Length of the video, in seconds. */
  seconds: number;
  /** How long rendering took, in milliseconds. */
  took: number;
}

/**
 * Everything the commands have to say to whoever runs them. The commands
 * themselves never write to the terminal, so that what they do is the same
 * whichever of the two outputs is in use: `plain` for programs, and the one in
 * `ui` for people.
 */
export interface Output {
  /** Text that is likely to be copied, such as a path. It is never wrapped or cut. */
  line(text?: string): void;
  /** Something that worked. */
  done(text: string): void;
  /** Something to know about, though nothing went wrong. */
  note(text: string): void;
  /** What to run next, and what for. */
  next(purpose: string, command: string): void;
  error(message: string): void;
  help(text: string): void;
  storyboard(board: Storyboard): void;
  /** Every string that a video will show. None may be left out or cut. */
  text(board: Storyboard): void;
  added(result: ImportResult): void;
  published(packs: FoundPack[]): void;
  packs(packs: LocalPack[]): void;
  animations(packs: { pack: string; animations: Record<string, string[]> }[]): void;
  /** The result of one check of a pack, without repeats. */
  check(check: PackCheck): void;
  checked(errors: number, warnings: number): void;
  rendered(video: Rendered): void;
  /** Shows progress while `work` runs. `work` reports it from 0 to 100. */
  progress<T>(work: (report: (percent: number) => void) => Promise<T>): Promise<T>;
  /** Lets the person choose a session. @throws `Cancelled` when they leave instead. */
  choose(sessions: SessionRef[]): Promise<SessionRef>;
  /** Asks whether the text just listed may be published. Anything but a clear yes is a no. */
  confirm(): Promise<boolean>;
}

/** Whether someone is there to answer a question. */
export const isInteractive = () => process.stdin.isTTY === true && process.stdout.isTTY === true;

/** The output for whoever is there. */
export async function openOutput(): Promise<Output> {
  return plain;
}
