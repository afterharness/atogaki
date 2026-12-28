import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { Size, type Storyboard } from "@ekonte/schema";
import { compose } from "./compose.js";
import { audit, highlights, snapshot, type Finding } from "./engine.js";
import { resolvePack } from "./pack.js";
import { sampleBoards } from "./samples.js";

/** Outcome of one check on a pack. */
export interface PackCheck {
  /** What was checked, such as `full 16:9`. */
  name: string;
  findings: Finding[];
}

/** Fingerprints of frames at the busiest moments, where randomness would show. */
async function frames(board: Storyboard, dir: string): Promise<string[]> {
  const out = await snapshot(dir, highlights(board));
  const files = (await readdir(out)).filter((name) => /^frame.*\.png$|^at-.*\.png$/.test(name)).sort();
  return Promise.all(files.map(async (name) => createHash("sha256").update(await readFile(join(out, name))).digest("hex")));
}

/**
 * Tests a pack the way it will be used, on invented sessions: one with every
 * action, one with almost no data, and a tiny one that fails.
 *
 * In each output size it looks for script errors, blocked requests, and text
 * that is too small or too pale. It also builds the full film twice and
 * compares frames, since a render must be repeatable.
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
    Object.entries(boards).map(([kind, board]) => ({
      name: `${kind} ${size}`,
      async run() {
        const dir = join(root, `${kind}-${size.replace(":", "x")}`);
        await compose(board, { size, dir, cwd, strict: true });
        return audit(dir, { at: highlights(board) });
      },
    })),
  );
  jobs.push({
    name: "repeatable",
    async run() {
      const [first, second] = await Promise.all(
        ["a", "b"].map(async (copy) => {
          const dir = join(root, `repeat-${copy}`);
          await compose(boards.full, { size: "16:9", dir, cwd });
          return frames(boards.full, dir);
        }),
      );
      if (!first?.length || first.length !== second?.length) throw new Error("could not capture frames to compare");
      return first.flatMap((hash, index): Finding[] =>
        hash === second[index] ? [] : [{ kind: "runtime", code: "not_repeatable", severity: "error", message: `frame ${index + 1} of ${first.length} looks different on a second run` }],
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
