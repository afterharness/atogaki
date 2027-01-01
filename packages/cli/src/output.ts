import { basename } from "node:path";
import type { SessionRef } from "@atogaki/adapters";
import { openOf } from "@atogaki/director";
import { detail, type Changes, type ImportResult, type StepChange, type Unreadable, type Version } from "@atogaki/library";
import type { LocalPack } from "@atogaki/packs";
import type { PackCheck } from "@atogaki/render";
import { openedStep, type PackListing, type Storyboard } from "@atogaki/schema";
import { plain } from "./plain.js";
import type { Answers, Choices } from "./setup.js";

/** A published pack, and whether this computer has it already. */
export interface FoundPack {
  pack: PackListing;
  have: LocalPack["from"] | undefined;
}

/** Where a list of packs gets those from that are not on this computer. */
export interface PackSource {
  /** @throws when the published list cannot be had. */
  published(): Promise<PackListing[]>;
  /** @throws when the pack cannot be had, or does not work here. Nothing is changed then. */
  install(pack: PackListing): Promise<LocalPack>;
}

/** A video that was just written. */
export interface Rendered {
  file: string;
  /** Length of the video, in seconds. */
  seconds: number;
  /** How long rendering took, in milliseconds. */
  took: number;
}

/** A line in the history of a storyboard. */
export type HistoryEntry = Unreadable | (Version & {
  /** The storyboard is like this right now. */
  isCurrent: boolean;
});

/** What a storyboard looks like, in the names of its packs and theme. Those of one's own are paths, whose last part says enough. */
export const lookOf = ({ pack, with: joining = [], theme }: Storyboard): string =>
  [pack, ...joining, ...(theme ? [theme] : [])].map((name) => basename(name)).join(" + ");

/** What the cold open of a storyboard is: which one, and the step whose moment it shows. */
export const openingOf = (board: Storyboard): string => `${openOf(board)}, showing ${openedStep(board).id}: ${detail(openedStep(board)).slice(0, 80)}`;

/** What changed about a step that both storyboards have. Empty for one that was added or removed. */
export const inWords = ({ seconds, spotlight, animation, moved, reworded }: StepChange): string =>
  [
    seconds ? `${seconds[0]} s -> ${seconds[1]} s` : "",
    spotlight === undefined ? "" : spotlight ? "now the spotlight" : "no longer the spotlight",
    animation === undefined ? "" : animation === null ? "any animation" : `plays ${animation}`,
    moved ? "moved" : "",
    reworded ? "other text" : "",
  ].filter(Boolean).join(", ");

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
  /** The versions of a storyboard, oldest first. */
  history(entries: HistoryEntry[]): void;
  changes(changes: Changes): void;
  added(result: ImportResult): void;
  published(packs: FoundPack[]): void;
  packs(packs: LocalPack[]): void;
  /** Published packs that are not on this computer, to go below those that are. */
  available(packs: PackListing[]): void;
  animations(packs: { pack: string; animations: Record<string, string[]> }[]): void;
  /** The result of one check of a pack, without repeats. */
  check(check: PackCheck): void;
  checked(errors: number, warnings: number): void;
  rendered(video: Rendered): void;
  /** Says what is going on while `work` runs, and takes it away afterwards where the terminal can do that. */
  wait<T>(text: string, work: () => Promise<T>): Promise<T>;
  /** Shows progress while `work` runs. `work` reports it from 0 to 100. */
  progress<T>(work: (report: (percent: number) => void) => Promise<T>): Promise<T>;
  /** Lets the person choose a session, or "packs" to look at those first. @throws `Cancelled` when they leave instead. */
  choose(sessions: SessionRef[]): Promise<SessionRef | "packs">;
  /** Lets the person look through all packs, and install some. @throws `Cancelled` when they stop Atogaki instead of closing the list. */
  browse(local: LocalPack[], source: PackSource): Promise<void>;
  /**
   * Lets the person decide everything about the video of a session.
   * @param start the first answers, from the command line and the saved style.
   * @returns the answers, or null to choose another session.
   * @throws `Cancelled` when they leave instead.
   */
  setup(session: SessionRef, choices: Choices, start: Answers): Promise<Answers | null>;
  /**
   * Asks whether the text just listed may be published. Anything but a clear
   * yes is a no.
   * @param options.canHide the text is really shown, so `--abstract` would
   * make a difference. Nothing else keeps the code of others out of a video,
   * so the person is told about it here.
   */
  confirm(options: { canHide: boolean }): Promise<boolean>;
}

/** The person left a question open and wants to stop, which is no error. */
export class Cancelled extends Error {}

/** Whether someone is there to answer a question. */
export const isInteractive = () => process.stdin.isTTY === true && process.stdout.isTTY === true;

/** Whether a variable that is only there to be set, such as CI, is on. */
const isOn = (name: string) => !["", "0", "false"].includes(process.env[name] ?? "");

/**
 * The output for whoever is there: the one with colors and screens in a
 * terminal, and plain lines anywhere else. The first brings Ink and React
 * along, so it is only loaded when it is needed.
 */
export async function openOutput(): Promise<Output> {
  const isScreen = process.stdout.isTTY === true && process.env.TERM !== "dumb" && !isOn("CI");
  return isScreen ? (await import("./ui/index.js")).styled : plain;
}
