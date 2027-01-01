import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { ANY_OPEN, NO_OPEN, titleOf, toAbstract } from "@atogaki/director";
import { listPacks } from "@atogaki/packs";
import { matches, openingIds, playable, resolvePack, resolveTheme, type PackRef } from "@atogaki/render";
import { Cut, duration, Size } from "@atogaki/schema";
import type { Policy, Style } from "./policy.js";
import { commitWorks, draft, wholeSession, type Opened, type Work } from "./sessions.js";

export type Format = "mp4" | "gif";

/** Everything that decides what a video is like. Options on the command line and the saved style give the first answers. */
export interface Answers {
  abstract: boolean;
  /** The commit to show, or null for the whole session. */
  sha: string | null;
  cut: Cut;
  /** Empty for the session's own. */
  title: string;
  /** Digits, or empty to have it follow from the session. */
  seed: string;
  pack: string;
  /** Null for the colors that the pack brings. */
  theme: string | null;
  joining: string[];
  animations: string[];
  /** "none", "any", or the id of a cold open, which may be one of a pack that is no longer in use. */
  open: string;
  size: Size;
  format: Format;
  /** Null for the usual rate of the format. */
  fps: number | null;
  mute: boolean;
  draft: boolean;
  docker: boolean;
  /** As it was typed. Empty for a name after the title, in the current folder. */
  file: string;
}

/** A pack as a storyboard names it, which is a path for one that is not installed. */
export interface NamedPack {
  name: string;
  ref: PackRef;
}

/** What there is to choose from for one session. */
export interface Choices {
  policy: Policy;
  /** The whole session, and then its commits. */
  works: Work[];
  /** The core pack first. */
  packs: NamedPack[];
}

/** The packs to choose from, and those that are on this computer but do not work. */
export interface Shelf {
  packs: NamedPack[];
  broken: { name: string; reason: string }[];
}

/**
 * Finds every pack on this computer, and those that the style names.
 * @throws when the style names a pack that is not there. One that merely
 * happens to be installed and broken is told about instead.
 */
export async function findPacks({ pack, with: joining = [] }: Partial<Style>): Promise<Shelf> {
  const shelf: Shelf = { packs: [{ name: "core", ref: await resolvePack("core") }], broken: [] };
  const asked = [...(pack ? [pack] : []), ...joining];
  for (const { name } of await listPacks()) {
    try {
      shelf.packs.push({ name, ref: await resolvePack(name) });
    } catch (error) {
      if (asked.includes(name)) throw error;
      shelf.broken.push({ name, reason: (error as Error).message });
    }
  }
  for (const name of asked) {
    if (!shelf.packs.some((item) => item.name === name)) shelf.packs.push({ name, ref: await resolvePack(name) });
  }
  return shelf;
}

/**
 * The name to choose a theme by. A style can name one by the id in its file,
 * which is only known while its pack is in use, so it is named by its pack
 * instead, and can be combined with any other.
 * @throws when there is no such theme.
 */
export async function findTheme(theme: string | undefined, pack: string, joining: string[], packs: NamedPack[]): Promise<string | null> {
  if (!theme) return null;
  const inUse = [pack, ...joining].flatMap((name) => packs.find((item) => item.name === name) ?? []);
  await resolveTheme(theme, inUse.map(({ ref }) => ref));
  return inUse.find(({ ref }) => ref.theme?.id === theme)?.name ?? theme;
}

/** Everything that can be chosen for a session that was read. @throws when it has nothing to show. */
export async function findChoices(opened: Opened, packs: NamedPack[]): Promise<Choices> {
  const whole = wholeSession(opened);
  planned(whole, "standard", policyHides(opened.policy));
  return { policy: opened.policy, works: [whole, ...(await commitWorks(opened))], packs };
}

const policyHides = (policy: Policy) => policy.level === "abstract";

const isAbstract = (answers: Answers, { policy }: Choices) => answers.abstract || policyHides(policy);

export const workOf = ({ sha }: Answers, { works }: Choices): Work => works.find(({ commit }) => (commit?.sha ?? null) === sha) ?? (works[0] as Work);

/** The packs that will be in the film: the one with the world, those that join in, and the core pack, which always fills the gaps. */
function inUse({ pack, joining }: Answers, { packs }: Choices): PackRef[] {
  const named = [pack, ...joining, "core"].flatMap((name) => packs.find((item) => item.name === name)?.ref ?? []);
  return [...new Map(named.map((ref) => [ref.dir, ref])).values()];
}

/** The look that was chosen. What only concerns packs that are no longer in use is left out, as a storyboard may not mention it. */
export function styleOf(answers: Answers, choices: Choices): Omit<Style, "open"> {
  const joining = answers.joining.filter((name) => name !== answers.pack && name !== "core");
  const ids = playable([], inUse(answers, choices)).map(({ id }) => id);
  const animations = answers.animations.filter((pattern) => ids.some((id) => matches(id, pattern.replace(/^!/, ""))));
  return {
    pack: answers.pack,
    with: joining.length > 0 ? joining : undefined,
    animations: animations.length > 0 ? animations : undefined,
    theme: answers.theme ?? undefined,
  };
}

/** The cold open that was chosen. One that went with its pack makes room for any other. */
const openIn = (answers: Answers, choices: Choices): string =>
  [NO_OPEN, ANY_OPEN, ...inUse(answers, choices).flatMap(openingIds)].includes(answers.open) ? answers.open : ANY_OPEN;

/** The planning options that were chosen. */
export const planOf = (answers: Answers, choices: Choices) => ({
  cut: answers.cut,
  ...(answers.open === NO_OPEN ? {} : { open: openIn(answers, choices) }),
  ...(answers.title.trim() ? { title: answers.title.trim() } : {}),
  ...(answers.seed ? { seed: Number(answers.seed) } : {}),
  ...(answers.abstract ? { abstract: true } : {}),
});

interface Outline {
  title: string;
  seconds: number;
}

/** The outlines of each work so far, by the answers that make a difference to them. */
const outlines = new WeakMap<Work, Map<string, Outline>>();

/**
 * Plans a work, once for every length with and without its text, and with and without a cold open. The form asks
 * with every key, and planning a session of many hours takes longer than
 * typing a letter does.
 * @throws when it has nothing to show.
 */
function planned(work: Work, cut: Cut, abstract: boolean, open = NO_OPEN): Outline {
  const known = outlines.get(work) ?? new Map<string, Outline>();
  outlines.set(work, known);
  const key = `${cut} ${abstract} ${open}`;
  let found = known.get(key);
  if (!found) {
    const full = draft(work, { cut, abstract, open });
    const board = abstract ? toAbstract(full) : full;
    found = { title: board.title, seconds: duration(board) };
    known.set(key, found);
  }
  return found;
}

/** The title and the length that a video will have, before it is planned for good. */
export function outline(answers: Answers, choices: Choices): Outline {
  const abstract = isAbstract(answers, choices);
  const { title, seconds } = planned(workOf(answers, choices), answers.cut, abstract, answers.open === NO_OPEN ? NO_OPEN : ANY_OPEN);
  const typed = answers.title.trim();
  // An abstract film goes by a title of its own, whatever is typed.
  return { title: typed && !abstract ? titleOf(typed) : title, seconds };
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "reel";

/** What a video is called unless someone names it. */
export const fileName = (title: string, size: Size, format: Format) => `${slug(title)}${size === "16:9" ? "" : `-${size.replace(":", "x")}`}.${format}`;

const ENDING = /\.(mp4|gif)$/i;

/** The format that a file name asks for with its ending, if any. */
export const formatOf = (file: string): Format | undefined => ENDING.exec(file)?.[1]?.toLowerCase() as Format | undefined;

/**
 * Where a video goes. No shell reads what is typed here, so a leading `~` is
 * looked after, a name that ends in a slash is a folder, and a missing ending
 * is added.
 */
export function destination({ file, size, format }: Pick<Answers, "file" | "size" | "format">, title: string): string {
  const typed = file.trim().replace(/^~(?=\/|$)/, homedir());
  if (!typed || typed.endsWith("/")) return resolve(typed, fileName(title, size, format));
  return resolve(ENDING.test(typed) ? typed : `${typed}.${format}`);
}

/** One way to answer a question, and what it changes. */
export interface Option {
  label: string;
  help: string;
  change: Partial<Answers>;
}

/** One of several things that can each be on or off. */
export interface Item {
  id: string;
  note: string;
  on: boolean;
  /** What turning it over changes. */
  change: Partial<Answers>;
}

/**
 * A question, as a row of the form. Rows with the same group belong together.
 * A choice with `many` gets more options with every pack that is installed, so
 * its options are in a list of their own instead of next to each other.
 */
export type Row = { id: string; label: string; group: string } & (
  | { kind: "choice"; options: Option[]; at: number; many?: true }
  | { kind: "text"; text: string; empty: string; help: string; change: (text: string) => Partial<Answers> }
  | { kind: "list"; summary: string; help: string; items: Item[] }
);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A choice among fixed values. */
function choice<K extends keyof Answers>(answers: Answers, key: K, options: { value: Answers[K]; label: string; help: string }[]): { kind: "choice"; options: Option[]; at: number } {
  return {
    kind: "choice",
    at: Math.max(0, options.findIndex(({ value }) => value === answers[key])),
    options: options.map(({ value, label, help }) => ({ label, help, change: { [key]: value } as Partial<Answers> })),
  };
}

function themeRow(answers: Answers, { packs }: Choices): Row {
  const themes = [
    { value: null, label: "the world's own", help: "The colors and fonts that the world comes with." },
    { value: "dawn", label: "dawn", help: "Starts before sunrise and ends in daylight." },
    { value: "night", label: "night", help: "The sun never comes up." },
    ...packs.filter(({ ref }) => ref.theme).map(({ name, ref }) => ({ value: name, label: ref.id, help: `The colors and fonts of ${ref.id}, in any world.` })),
  ];
  const { theme } = answers;
  if (theme !== null && !themes.some(({ value }) => value === theme)) themes.push({ value: theme, label: basename(theme), help: `The theme in ${theme}` });
  return { id: "theme", label: "Colors", group: "look", many: true, ...choice(answers, "theme", themes) };
}

function joiningRow(answers: Answers, { packs }: Choices): Row {
  const { joining } = answers;
  const items = packs
    .filter(({ name, ref }) => name !== "core" && name !== answers.pack && Object.keys(ref.animations).length > 0)
    .map(({ name, ref }) => {
      const on = joining.includes(name);
      return { id: ref.id, note: plural(Object.values(ref.animations).flat().length, "animation"), on, change: { joining: on ? joining.filter((other) => other !== name) : [...joining, name] } };
    });
  return {
    id: "with", label: "Joining in", group: "look", kind: "list", items,
    summary: items.filter(({ on }) => on).map(({ id }) => id).join(", ") || "no other pack",
    help: "Packs whose animations mix with those of the world. The sounds stay the world's own.",
  };
}

/**
 * The animations of the packs in use. Patterns are kept as they are for as
 * long as they can be, since naming an animation of the core pack also makes
 * it more than a stopgap.
 */
function animationsRow(answers: Answers, choices: Choices): Row {
  const packs = inUse(answers, choices);
  const { animations: patterns } = answers;
  const all = playable(patterns, packs);
  const turn = ({ id, plays }: (typeof all)[number]): string[] => {
    if (plays) return [...patterns, `!${id}`];
    const without = patterns.filter((pattern) => pattern !== `!${id}`);
    if (playable(without, packs).find((item) => item.id === id)?.plays) return without;
    // Left out by a wildcard, or by a list of others, so every exception is spelled out instead.
    return all.filter((item) => !item.plays && item.id !== id).map((item) => `!${item.id}`);
  };
  const on = all.filter(({ plays }) => plays).length;
  return {
    id: "animations", label: "Animations", group: "look", kind: "list",
    summary: on === all.length ? `all ${all.length}` : `${on} of ${all.length}`,
    help: answers.pack === "core" ? "Which ones may play. Atogaki picks one of them for every step." : "Which ones may play. Those of core only fill in where the others have none.",
    items: all.map((item) => ({ id: item.id, note: item.action, on: item.plays, change: { animations: turn(item) } })),
  };
}

/**
 * The cold opens of the packs in use. Those of the core pack are only offered
 * where there are no others, as they are made for the city, but one that was
 * asked for by name stays.
 */
function openRow(answers: Answers, choices: Choices): Row {
  const packs = inUse(answers, choices);
  const offered = packs.filter(({ id }) => id !== "core" || answers.pack === "core");
  const from = offered.some((pack) => openingIds(pack).length > 0) ? offered : packs;
  const open = openIn(answers, choices);
  const own = packs.flatMap((pack) => Object.entries(pack.openings).map(([name, help]) => ({ value: `${pack.id}/${name}`, label: `${pack.id}/${name}`, help: `${help}.`, isOffered: from.includes(pack) })));
  return {
    id: "open", label: "Cold open", group: "look", many: true,
    ...choice({ ...answers, open }, "open", [
      { value: NO_OPEN, label: "off", help: "Starts with the prompt." },
      { value: ANY_OPEN, label: "any", help: "Starts with a flash of the moment that matters most. Atogaki picks how." },
      ...own.filter(({ value, isOffered }) => isOffered || value === open),
    ]),
  };
}

function fpsRow(answers: Answers): Row {
  const usual = answers.format === "gif" ? 15 : 30;
  const rates = [usual, usual * 2];
  if (answers.fps !== null && !rates.includes(answers.fps)) rates.push(answers.fps);
  const options = rates.map((rate) => ({ label: `${rate}`, help: rate === usual ? "Frames per second. This is the usual rate." : "Frames per second. More take longer to render.", change: { fps: rate === usual ? null : rate } }));
  return { id: "fps", label: "Frame rate", group: "file", kind: "choice", options, at: Math.max(0, rates.indexOf(answers.fps ?? usual)) };
}

/** Tells where the video goes, and whether something is lost by it. */
export function destinationHelp(answers: Answers, title: string): string {
  const path = destination(answers, title);
  const below = relative(process.cwd(), path);
  const shown = below.startsWith("..") ? path : join(".", below);
  return existsSync(path) ? `Replaces the ${shown} that is there now.` : `Writes ${shown}`;
}

/** All questions that make a difference with the answers so far, in order. */
export function rowsOf(answers: Answers, choices: Choices): Row[] {
  const { policy, works, packs } = choices;
  const { title, seconds } = outline(answers, choices);
  const gif = answers.format === "gif";
  const hide = { label: "abstract", help: "Hides all code, names, and text, and draws signs of an invented script instead." };
  const text: Row = policy.level === "abstract"
    ? { id: "abstract", label: "Text", group: "content", kind: "choice", at: 0, options: [{ ...hide, help: `Always hidden here: ${policy.reason}`, change: {} }] }
    : { id: "abstract", label: "Text", group: "content", ...choice(answers, "abstract", [{ value: false, label: "shown", help: "Shows the prompt, code, commands, and file names, once you have approved them." }, { value: true, ...hide }]) };
  const lengths = { teaser: "About 12 seconds at most.", standard: "As long as what happened calls for.", deep: "Shows more of the steps." };
  return [
    text,
    ...(works.length > 1
      ? [{ id: "sha", label: "Part", group: "content", ...choice(answers, "sha", works.map(({ commit }) => commit
          ? { value: commit.sha, label: `${commit.sha} ${commit.subject}`, help: "Only the work behind this commit, with its subject in place of the prompt." }
          : { value: null, label: "the whole session", help: `Or one of its ${plural(works.length - 1, "commit")}, newest first.` })) } satisfies Row]
      : []),
    { id: "cut", label: "Length", group: "content", ...choice(answers, "cut", Cut.options.map((cut) => ({ value: cut, label: cut, help: `${lengths[cut]}${cut === answers.cut ? ` This one takes ${Math.round(seconds)} seconds.` : ""}` }))) },
    ...(isAbstract(answers, choices)
      ? []
      : [{ id: "title", label: "Title", group: "content", kind: "text", text: answers.title, empty: title, help: "Names the video in your library, and its file. It is never on screen.", change: (typed) => ({ title: typed }) } satisfies Row]),
    { id: "pack", label: "World", group: "look", many: true, ...choice(answers, "pack", packs.map(({ name, ref }) => ({ value: name, label: ref.id, help: ref.description ?? "" }))) },
    themeRow(answers, choices),
    joiningRow(answers, choices),
    animationsRow(answers, choices),
    openRow(answers, choices),
    { id: "seed", label: "Mix", group: "look", kind: "text", text: answers.seed, empty: "automatic", help: "Any number gives another mix of the same animations.", change: (typed) => ({ seed: typed.replace(/\D/g, "").slice(0, 9) }) },
    { id: "size", label: "Shape", group: "file", ...choice(answers, "size", [{ value: "16:9", label: "16:9", help: "Wide, 1920 × 1080." }, { value: "1:1", label: "1:1", help: "Square, 1080 × 1080." }, { value: "9:16", label: "9:16", help: "Upright, 1080 × 1920. For Shorts, Reels, and TikTok." }]) },
    {
      id: "format", label: "Format", group: "file", kind: "choice", at: gif ? 1 : 0,
      options: (["mp4", "gif"] as const).map((format) => ({
        label: format.toUpperCase(),
        help: format === "gif" ? "Small and silent, such as for a pull request." : "A video with sound.",
        change: { format, file: answers.file.replace(ENDING, `.${format}`), ...(format === answers.format ? {} : { fps: null }) },
      })),
    },
    fpsRow(answers),
    ...(gif ? [] : [{ id: "mute", label: "Sound", group: "file", ...choice(answers, "mute", [{ value: false, label: "on", help: "The sounds of the world." }, { value: true, label: "off", help: "No sound at all." }]) } satisfies Row]),
    { id: "draft", label: "Quality", group: "file", ...choice(answers, "draft", [{ value: false, label: "full", help: "For sharing." }, { value: true, label: "draft", help: "Faster and rougher, to try something out." }]) },
    { id: "docker", label: "Render", group: "file", ...choice(answers, "docker", [{ value: false, label: "on this computer", help: "The usual way." }, { value: true, label: "in Docker", help: "Gives identical files on every computer. Docker has to be running." }]) },
    {
      id: "file", label: "File", group: "file", kind: "text", text: answers.file, empty: fileName(title, answers.size, answers.format), help: destinationHelp(answers, title),
      change: (typed) => {
        const format = formatOf(typed);
        return { file: typed, ...(format && format !== answers.format ? { format, fps: null } : {}) };
      },
    },
  ];
}

/** The answers in a few words, to be left in the terminal. */
export function summary(answers: Answers, choices: Choices): string[] {
  const rows = rowsOf(answers, choices);
  return ["pack", "theme", "open", "abstract", "sha", "cut", "size", "format"].flatMap((id) => {
    const row = rows.find((item) => item.id === id);
    if (row?.kind !== "choice" || (row.at === 0 && ["theme", "open", "sha"].includes(id))) return [];
    const label = row.options[row.at]?.label ?? "";
    if (id === "open") return [`opens with ${label}`];
    return id === "abstract" ? (label === "abstract" ? [label] : []) : [label];
  });
}
