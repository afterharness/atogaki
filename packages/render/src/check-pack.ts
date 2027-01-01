import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { included } from "@atogaki/packs";
import { schedule, Size, type Storyboard } from "@atogaki/schema";
import { contrast, type Theme } from "@atogaki/stage";
import { compose, type ComposeOptions } from "./compose.js";
import { audit, highlights, pictures, sheet, type Finding } from "./engine.js";
import { checkPatterns, matches, resolvePack, type PackRef } from "./pack.js";
import { castBoard, MOMENTS, openingReel, sampleBoards } from "./samples.js";

/** Outcome of one check on a pack. */
export interface PackCheck {
  /** What was checked, such as `full 16:9`. */
  name: string;
  findings: Finding[];
}

export interface CheckOptions {
  cwd?: string;
  sizes?: Size[];
  /** Check only these animations and cold opens, by id or `pack/*`, and leave out the rest of the test. */
  animations?: string[];
  /** Folder for pictures of the pack at work, since no test can tell whether it looks good. */
  stills?: string;
  /** Called as each check finishes. */
  onCheck?: (check: PackCheck) => void;
}

/** Shares of an animation at which to take a picture. It should be readable by the third. */
const POSES = [0.1, 0.25, 0.4, 0.55, 0.7, 0.9];

/** The same for a cold open, beginning with the first frame, which is the cover of the video. */
const OPENING_POSES = [0, 0.2, 0.5, 0.85];

/** Least contrast between a panel and the text on it, as WCAG asks for. */
const READABLE = 4.5;

/** The worlds that a theme is tried on: those that everyone has, as it can be chosen for any of them. */
const worlds = async (): Promise<string[]> => ["core", ...(await included()).map(({ name }) => name)];

const error = (code: string, message: string): Finding => ({ kind: "runtime", code, severity: "error", message });

/** Finds text colors of a theme that would be hard to read on its panels. */
export function checkTheme({ colors }: Theme): Finding[] {
  return (["onPanel", "mutedOnPanel", "agent", "look", "good", "bad"] as const).flatMap((name) => {
    const ratio = contrast(colors.panel, colors[name]);
    return ratio >= READABLE ? [] : [error("pale_theme", `colors.${name} has a contrast of ${ratio.toFixed(1)} on colors.panel, and text needs ${READABLE}`)];
  });
}

/**
 * Draws the same moments of a film twice, the second time backwards and with
 * other moments in between. A render does that too, as it splits a film
 * among several browsers, so frames must not depend on the ones before.
 */
async function checkRepeats(film: ComposeOptions & { board: Storyboard; at?: number[] }): Promise<Finding[]> {
  const { board, dir, at = highlights(board), ...options } = film;
  const between = at.map((t) => Number((t * 0.93).toFixed(3))).filter((t) => !at.includes(t));
  const [first, second] = await Promise.all(
    [at, [...at, ...between].sort((a, b) => b - a)].map(async (moments, copy) => {
      const folder = await compose(board, { ...options, dir: `${dir}-${copy}`, mute: true });
      const { files } = await pictures(folder, moments);
      return Promise.all(at.map(async (t) => {
        const file = files.get(t);
        if (!file) throw new Error(`could not capture the frame at ${t} s`);
        return createHash("sha256").update(await readFile(file)).digest("hex");
      }));
    }),
  );
  return at.flatMap((time, index) =>
    first?.[index] === second?.[index] ? [] : [{ ...error("not_repeatable", "the frame looks different when others are drawn before it; compute it from the shot alone, and keep nothing between calls"), time }],
  );
}

/**
 * Tests a pack the way it will be used, on invented sessions.
 *
 * In each output size, it plays a film with every animation of the pack, all
 * of its cold opens with every kind of moment, a film
 * with every action, one with almost no data, one with all text hidden, one
 * with a large team, and a tiny one that fails. It looks for script errors, blocked requests, and text
 * that is too small or too pale. The pack is also tried in the other default
 * themes, its own theme on the other worlds, and frames are compared, since a
 * render must be repeatable.
 *
 * @throws when the pack cannot be found or bundled.
 */
export async function checkPack(name: string, options: CheckOptions = {}): Promise<PackCheck[]> {
  const { cwd = process.cwd(), sizes = Size.options, animations = [], stills } = options;
  const pack: PackRef = await resolvePack(name, cwd);
  const openingIds = Object.keys(pack.openings).map((opening) => `${pack.id}/${opening}`);
  checkPatterns(animations.filter((pattern) => !openingIds.some((id) => matches(id, pattern))), [pack]);
  const { full, ...others } = sampleBoards(name);
  const reel = openingReel(pack, full, animations);
  const shown = castBoard(pack, name, animations);
  const hasAnimations = shown.cast.ids.some(Boolean);
  const root = await mkdtemp(join(tmpdir(), "atogaki-pack-"));
  if (stills) await mkdir(stills, { recursive: true });
  const jobs: { name: string; run: () => Promise<Finding[]> }[] = [];
  const add = (title: string, run: (dir: string) => Promise<Finding[]>) => jobs.push({ name: title, run: () => run(join(root, title.replace(/\W+/g, "-"))) });
  const film = async (board: Storyboard, dir: string, size: Size, more: Partial<ComposeOptions> = {}, at = highlights(board)) => {
    await compose(board, { size, dir, cwd, strict: true, ...more });
    return audit(dir, { at });
  };
  /** Moments of every cold open in the reel, at these shares of its time. */
  const inReel = (poses: number[]) => reel.flatMap(({ seconds }, index) => poses.map((p) => Number(((index + p) * seconds).toFixed(3))));

  if (hasAnimations) {
    for (const size of sizes) {
      add(`animations ${size}`, async (dir) => {
        const findings = await film(shown.board, dir, size, { cast: shown.cast });
        if (stills) await poseAnimations(dir, size, stills, shown);
        return findings;
      });
    }
    add("animations repeatable", (dir) => checkRepeats({ board: shown.board, cast: shown.cast, dir, size: sizes[0] as Size, cwd }));
  }
  if (reel.length > 0) {
    for (const size of sizes) {
      add(`openings ${size}`, async (dir) => {
        const findings = await film(full, dir, size, { openings: reel, mute: true }, inReel([0, 0.5]));
        if (stills) await poseOpenings(dir, size, stills, reel, inReel(OPENING_POSES));
        return findings;
      });
    }
    add("openings abstract", (dir) => film(others.abstract, dir, sizes[0] as Size, { openings: openingReel(pack, others.abstract, animations), mute: true }, inReel([0, 0.5])));
    add("openings repeatable", (dir) => checkRepeats({ board: full, openings: reel, at: inReel([0.3]), dir, size: sizes[0] as Size, cwd }));
  }
  if (animations.length === 0) {
    if (pack.theme) {
      const { theme } = pack;
      add("theme", async () => checkTheme(theme));
      for (const world of (await worlds()).filter((world) => world !== pack.id && (world !== "core" || pack.entry))) {
        add(`theme on ${world}`, (dir) => film({ ...full, pack: world, theme: name }, dir, sizes[0] as Size, { mute: true }));
      }
    }
    for (const size of sizes) {
      add(`full ${size}`, async (dir) => {
        const findings = await film(full, dir, size);
        if (stills) await keepSheets((await pictures(dir, highlights(full))).folder, stills, `film-${label(size)}`);
        return findings;
      });
      for (const [kind, board] of Object.entries(others)) add(`${kind} ${size}`, (dir) => film(board, dir, size));
    }
    if (pack.entry) for (const theme of pack.theme ? ["dawn", "night"] : ["night"]) add(`in ${theme}`, (dir) => film({ ...full, theme }, dir, sizes[0] as Size, { mute: true }));
    add("repeatable", (dir) => checkRepeats({ board: full, dir, size: sizes[0] as Size, cwd }));
  }

  const checks: PackCheck[] = [];
  const queue = [...jobs];
  // Each check runs its own browser, so leave most of the machine free.
  const workers = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 3)));
  try {
    // All of them have to stop before their folder goes, also when one fails.
    const done = await Promise.allSettled(
      Array.from({ length: workers }, async () => {
        for (let job = queue.shift(); job; job = queue.shift()) {
          const check = { name: job.name, findings: await job.run() };
          checks.push(check);
          options.onCheck?.(check);
        }
      }),
    );
    const failed = done.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  return checks;
}

/** How the pictures of an animation go on a sheet, so that all of them fit on a screen in every shape. */
const SHEETS: Record<Size, { columns: number; width: number }> = {
  "16:9": { columns: 2, width: 900 },
  "1:1": { columns: 3, width: 640 },
  "9:16": { columns: 6, width: 400 },
};

const label = (size: Size) => size.replace(":", "x");

/** Copies the overview of some pictures, which is on several sheets when there are many. */
async function keepSheets(folder: string, stills: string, name: string): Promise<void> {
  for (const sheet of await readdir(folder)) {
    const number = /^contact-sheet(-\d+)?\.jpg$/.exec(sheet);
    if (number) await cp(join(folder, sheet), join(stills, `${name}${number[1] ?? ""}.jpg`));
  }
}

/** Saves a sheet for every animation, named after it, that shows how it goes. */
async function poseAnimations(dir: string, size: Size, stills: string, { board, cast }: ReturnType<typeof castBoard>): Promise<void> {
  const slots = schedule(board);
  const poses = cast.ids.flatMap((id, index) => {
    const { start, end } = slots[index] as { start: number; end: number };
    return id ? [{ id, at: POSES.map((p) => Number((start + (end - start) * p).toFixed(3))) }] : [];
  });
  const { files } = await pictures(dir, poses.flatMap(({ at }) => at));
  for (const { id, at } of poses) {
    const frames = at.flatMap((t) => files.get(t) ?? []);
    if (frames.length < at.length) throw new Error(`could not capture all frames of ${id}`);
    await sheet(frames, join(stills, `${id.split("/").at(-1)}-${label(size)}.jpg`), SHEETS[size]);
  }
}

/** The same for cold opens: four poses each, on a row for every kind of moment where there is room. */
const OPENING_SHEETS: typeof SHEETS = {
  "16:9": { columns: 4, width: 640 },
  "1:1": { columns: 4, width: 480 },
  "9:16": { columns: 12, width: 260 },
};

/** Saves a sheet for every cold open, that shows how it goes with each kind of moment. */
async function poseOpenings(dir: string, size: Size, stills: string, reel: { id: string }[], at: number[]): Promise<void> {
  const { files } = await pictures(dir, at);
  const each = OPENING_POSES.length * MOMENTS;
  for (let first = 0; first < reel.length; first += MOMENTS) {
    const { id } = reel[first] as { id: string };
    const from = first * OPENING_POSES.length;
    const frames = at.slice(from, from + each).flatMap((t) => files.get(t) ?? []);
    if (frames.length < each) throw new Error(`could not capture all frames of ${id}`);
    await sheet(frames, join(stills, `open-${id.split("/").at(-1)}-${label(size)}.jpg`), OPENING_SHEETS[size]);
  }
}
