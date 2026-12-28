import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { Size, type Storyboard } from "@ekonte/schema";
import { compose } from "./compose.js";
import { audit, restingPoints, snapshot, type Finding } from "./engine.js";
import { resolvePack } from "./pack.js";
import { sampleBoards } from "./samples.js";

/** Outcome of one check on a pack. */
export interface PackCheck {
  /** What was checked, such as `rich 9:16`. */
  name: string;
  findings: Finding[];
}

const NAMES = ["quiet", "standard", "rich", "bare"];

/** Fingerprints of frames in the middle of the action, where randomness would show. */
async function frames(board: Storyboard, dir: string): Promise<string[]> {
  let start = 0;
  const times = board.beats.map((beat) => {
    start += beat.seconds;
    return Number((start - beat.seconds * 0.55).toFixed(2));
  });
  const out = await snapshot(dir, times);
  const files = (await readdir(out)).filter((name) => /^frame.*\.png$|^at-.*\.png$/.test(name)).sort();
  return Promise.all(files.map(async (name) => createHash("sha256").update(await readFile(join(out, name))).digest("hex")));
}

/**
 * Tests a pack the way it will be used, on invented sessions that cover every
 * action at every level, with full data and with almost none.
 *
 * In each output size it looks for script errors, blocked requests, text that
 * leaves the safe area, and weak contrast. It also builds the richest film
 * twice and compares frames, since a render must be repeatable.
 *
 * @param onCheck called as each check finishes.
 * @throws when the pack cannot be found or bundled.
 */
export async function checkPack(name: string, options: { cwd?: string; sizes?: Size[]; onCheck?: (check: PackCheck) => void } = {}): Promise<PackCheck[]> {
  const cwd = options.cwd ?? process.cwd();
  await resolvePack(name, cwd);
  const boards = sampleBoards(name);
  const root = await mkdtemp(join(tmpdir(), "ekonte-pack-"));
  const jobs: { name: string; run: () => Promise<Finding[]> }[] = (options.sizes ?? Size.options).flatMap((size) =>
    boards.map((board, index) => ({
      name: `${NAMES[index]} ${size}`,
      async run() {
        const dir = join(root, `${index}-${size.replace(":", "x")}`);
        await compose(board, { size, dir, cwd });
        return audit(dir, { at: restingPoints(board) });
      },
    })),
  );
  jobs.push({
    name: "repeatable",
    async run() {
      const board = boards[2] as Storyboard;
      const [first, second] = await Promise.all(
        ["a", "b"].map(async (copy) => {
          const dir = join(root, `repeat-${copy}`);
          await compose(board, { size: "9:16", dir, cwd });
          return frames(board, dir);
        }),
      );
      if (!first?.length || first.length !== second?.length) throw new Error("could not capture frames to compare");
      return first.flatMap((hash, index): Finding[] =>
        hash === second[index]
          ? []
          : [{ kind: "runtime", code: "not_repeatable", severity: "error", message: `the ${board.beats[index]?.action} scene looks different on a second run` }],
      );
    },
  });
  const checks: PackCheck[] = [];
  const queue = [...jobs];
  // Each check runs its own browser, so leave most of the machine free.
  const workers = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 3)));
  try {
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (let job = queue.shift(); job; job = queue.shift()) {
          const check = { name: job.name, findings: await job.run() };
          checks.push(check);
          options.onCheck?.(check);
        }
      }),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  return checks;
}
