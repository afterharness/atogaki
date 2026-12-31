import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseStoryboard, Storyboard } from "@atogaki/schema";
import { z } from "zod";

/** Why a version was saved. */
export const Reason = z.enum(["planned", "edited", "rendered", "restored"]);
export type Reason = z.infer<typeof Reason>;

/** One saved state of a storyboard. Its file never changes once it is written. */
export const Version = z.object({
  v: z.literal(1),
  number: z.number().int().positive(),
  created: z.iso.datetime(),
  reason: Reason,
  from: z.number().int().positive().optional().describe("The version that this one was made from"),
  board: Storyboard,
});
export type Version = z.infer<typeof Version>;

/** A version whose file is broken, or was written by a newer Atogaki. */
export interface Unreadable {
  number: number;
  problem: string;
}

/** Whether a version could be read. */
export const isReadable = (version: Version | Unreadable): version is Version => "board" in version;

/** The storyboard that people and agents edit, as opposed to its saved versions. */
export interface WorkingCopy {
  file: string;
  /** It is somewhere else than in Atogaki's own folder, such as in a repo. */
  isOutside: boolean;
}

/** What became of a working copy that is about to be replaced. */
export interface Kept {
  /** The version that holds the same, whether or not it was saved just now. */
  version?: Version;
  /** Where a working copy went that is no valid storyboard, and so cannot be a version. */
  invalid?: string;
}

/** Contents of `source.json`. */
const Source = z.object({ cwd: z.string().nullable().optional(), file: z.string().optional() });

const FILE = /^(\d{4,})\.json$/;

/** Codes of file systems that have no hard links. */
const NO_LINKS = ["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"];

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Text of a file, or null when there is none. */
const readIfThere = (file: string): Promise<string | null> =>
  readFile(file, "utf8").catch((error: unknown) => {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  });

/** A storyboard as it is after a trip to the disk, so that two of them can be compared. */
const tidy = (board: Storyboard): Storyboard => Storyboard.parse(JSON.parse(JSON.stringify(board)));

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The storyboards under `~/.atogaki/sessions`, each with every state that was
 * worth keeping. A project is the folder of one storyboard, and goes by the
 * name of that folder.
 *
 * Versions are whole copies in files with a number for a name. There is no
 * list of them that could get out of step, and no lock: a version is put in
 * place in one go, and only if its number is still free.
 */
export class Projects {
  readonly #home: string;

  /** @param home Atogaki's own folder, usually `~/.atogaki`. */
  constructor(home: string) {
    this.#home = resolve(home);
  }

  /**
   * The folder of a project, whether or not it exists.
   * @throws when the name could lead out of the folder for sessions. Names
   * come from `library.json` too, which anyone can edit.
   */
  dir(project: string): string {
    if (!/^[\w.-]+$/.test(project) || /^\.+$/.test(project)) throw new Error(`"${project}" is not the name of a saved storyboard`);
    return join(this.#home, "sessions", project);
  }

  /** Every version, oldest first. One that cannot be read is listed as such, and hides none of the others. */
  async list(project: string): Promise<(Version | Unreadable)[]> {
    const numbers = await this.#numbers(project);
    return Promise.all(numbers.map((number) => this.read(project, number).catch((error: unknown) => ({ number, problem: messageOf(error) }))));
  }

  /** @throws when there is no such version, or it cannot be read. */
  async read(project: string, number: number): Promise<Version> {
    const text = await readIfThere(this.#file(project, number));
    if (text === null) throw new Error(`there is no version ${number}`);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error(`version ${number} is not valid JSON`);
    }
    const result = Version.safeParse(value);
    if (!result.success) throw new Error(`version ${number} is broken, or from a newer Atogaki\n${z.prettifyError(result.error)}`);
    return result.data;
  }

  /**
   * Saves a storyboard as a new version, unless there is one like it.
   *
   * What was planned or restored is compared with the latest version only, as
   * going back to an old state is a part of the history. What was edited or
   * rendered is compared with all of them: a render in another look is saved
   * after the working copy, which nobody has edited because of that.
   *
   * @param from the version it was made from. For an edit, that is the last
   * one that was the working copy.
   * @returns the new version, or the one that holds the same already.
   */
  async save(project: string, board: Storyboard, reason: Reason, from?: number): Promise<Version> {
    const clean = tidy(board);
    const folder = join(this.dir(project), "versions");
    await mkdir(folder, { recursive: true });
    const draft = join(folder, `${randomUUID()}.tmp`);
    try {
      for (;;) {
        const all = await this.list(project);
        const readable = all.filter(isReadable);
        const latest = all.at(-1);
        const rivals = reason === "edited" || reason === "rendered" ? readable : latest && isReadable(latest) ? [latest] : [];
        const same = rivals.findLast((version) => isDeepStrictEqual(version.board, clean));
        if (same) return same;
        const origin = from ?? (reason === "edited" ? readable.findLast((version) => version.reason !== "rendered")?.number : undefined);
        const version: Version = {
          v: 1,
          number: (latest?.number ?? 0) + 1,
          created: new Date().toISOString(),
          reason,
          ...(origin === undefined ? {} : { from: origin }),
          board: clean,
        };
        await writeFile(draft, JSON.stringify(version, null, 2) + "\n");
        if (await this.#place(draft, this.#file(project, version.number))) return version;
      }
    } finally {
      await rm(draft, { force: true });
    }
  }

  /** Finds the working copy, which need not exist. */
  async workingCopy(project: string): Promise<WorkingCopy> {
    const dir = this.dir(project);
    const text = await readIfThere(join(dir, "source.json"));
    const file = text === null ? undefined : Source.parse(JSON.parse(text)).file;
    return file ? { file, isOutside: true } : { file: join(dir, "storyboard.json"), isOutside: false };
  }

  /**
   * Notes where a working copy outside of Atogaki's folder is, so that its
   * versions can find the way back to it.
   */
  async linkOutside(project: string, file: string): Promise<void> {
    await mkdir(this.dir(project), { recursive: true });
    await writeFile(join(this.dir(project), "source.json"), JSON.stringify({ file }) + "\n");
  }

  /** The number of the version that is the same as the working copy. Undefined when that was edited since, is broken, or is gone. */
  async current(project: string): Promise<number | undefined> {
    const text = await readIfThere((await this.workingCopy(project)).file);
    try {
      const board = parseStoryboard(text ?? "");
      return (await this.list(project)).filter(isReadable).findLast((version) => isDeepStrictEqual(version.board, board))?.number;
    } catch {
      return undefined;
    }
  }

  /**
   * Makes sure that nothing is lost when the working copy is replaced.
   * @throws when it cannot be kept. It must not be replaced then.
   */
  async keep(project: string): Promise<Kept> {
    const { file } = await this.workingCopy(project);
    const text = await readIfThere(file);
    if (text === null) return {};
    let board: Storyboard;
    try {
      board = parseStoryboard(text);
    } catch {
      const invalid = join(this.dir(project), "storyboard.invalid.json");
      await writeFile(invalid, text);
      return { invalid };
    }
    return { version: await this.save(project, board, "edited") };
  }

  /**
   * Makes a version the working copy again, after keeping the current one. The
   * project becomes the one that commands use when they are given none, except
   * when its working copy is somewhere else.
   * @throws when there is no such version, or it cannot be read. Nothing is changed then.
   */
  async restore(project: string, number: number): Promise<Kept & { file: string; restored: Version }> {
    const { board } = await this.read(project, number);
    const { file, isOutside } = await this.workingCopy(project);
    const kept = await this.keep(project);
    const restored = await this.save(project, board, "restored", number);
    await writeFile(file, JSON.stringify(board, null, 2) + "\n");
    if (!isOutside) await writeFile(join(this.#home, "current"), this.dir(project));
    return { ...kept, file, restored };
  }

  #file(project: string, number: number): string {
    return join(this.dir(project), "versions", `${String(number).padStart(4, "0")}.json`);
  }

  async #numbers(project: string): Promise<number[]> {
    const names = await readdir(join(this.dir(project), "versions")).catch((error: unknown) => {
      if (codeOf(error) === "ENOENT") return [];
      throw error;
    });
    return names.flatMap((name) => FILE.exec(name)?.[1] ?? []).map(Number).sort((a, b) => a - b);
  }

  /** Puts a finished file in its place in one step. Returns false when the place is taken. */
  async #place(draft: string, file: string): Promise<boolean> {
    try {
      await link(draft, file).catch((error: unknown) => {
        if (!NO_LINKS.includes(codeOf(error) ?? "")) throw error;
        return copyFile(draft, file, constants.COPYFILE_EXCL);
      });
      return true;
    } catch (error) {
      if (codeOf(error) === "EEXIST") return false;
      throw error;
    }
  }
}
