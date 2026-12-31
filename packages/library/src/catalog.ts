import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { isFile, saveFrame } from "./media.js";
import { Reel, ReelPatch, type Publication, type ReelView } from "./reel.js";

/** Contents of `library.json`. */
const Library = z.object({ v: z.literal(1), reels: z.array(Reel) });

/** What a newer Atogaki wrote to the library that this one does not know. */
interface Unknown {
  /** Fields next to the list of reels. */
  library: Record<string, unknown>;
  /** Fields of reels by id, each with the reel that they belong to. */
  reels: Map<string, { reel: Reel; fields: Record<string, unknown> }>;
}

/** The parts of an object that a format does not have. */
const beyond = (value: unknown, shape: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => !(key in shape)));

/** Age in milliseconds after which a lock was surely left behind by a crash. Changes take far less. */
const LOCK_STALE = 5_000;

/** How long to wait for a lock. Longer than a stale one lasts, so a crash never blocks the next change. */
const LOCK_WAIT = 15_000;

const LOCK_RETRY = 20;

/** Outcome of a change that was dropped because another process took over the lock. */
const LOST = Symbol("lost");

/** Whether text has the form of an id. Ids become file names, so nothing else may get that far. */
const isId = (id: string) => Reel.shape.id.safeParse(id).success;

const idOf = (file: string) => createHash("sha256").update(file).digest("hex").slice(0, 12);

/** Whether two entries describe the same rendering, whatever a person changed about them since. */
const isSameVideo = (a: Reel, b: Reel) => a.created === b.created && a.bytes === b.bytes && a.seconds === b.seconds;

/**
 * Checks a change made by a person, after trimming its text and dropping
 * repeated tags. Parts that are undefined count as not given.
 * @throws a `ZodError` when something is not allowed.
 */
function cleanPatch(patch: ReelPatch): ReelPatch {
  const trim = (value: unknown) => (typeof value === "string" ? value.trim() : value);
  const given = Object.entries(patch).filter(([, value]) => value !== undefined);
  const clean = Object.fromEntries(given) as Record<string, unknown>;
  if ("title" in clean) clean.title = trim(clean.title);
  if (Array.isArray(clean.tags)) clean.tags = [...new Set(clean.tags.map(trim))];
  return ReelPatch.parse(clean);
}

/**
 * The reels a person has made, kept as one JSON file with a folder of posters
 * next to it. The videos stay where they were rendered.
 *
 * A render may finish while the web app is open, so several processes can
 * change the library at once. Every change takes a lock, reads the file again,
 * and replaces it in one step; readers need no lock.
 *
 * An id that does not look like one is treated as a reel that does not exist.
 */
export class Catalog {
  readonly #home: string;
  readonly #file: string;
  readonly #lock: string;
  readonly #posters: string;
  /** Ends when the last change asked for in this process is done. */
  #queue: Promise<unknown> = Promise.resolve();
  /** Posters being made right now, by reel. */
  readonly #drawing = new Map<string, Promise<string | null>>();

  /** @param home Atogaki's own folder, usually `~/.atogaki`. It is created when first needed. */
  constructor(home: string) {
    this.#home = resolve(home);
    this.#file = join(this.#home, "library.json");
    this.#lock = join(this.#home, "library.lock");
    this.#posters = join(this.#home, "posters");
  }

  /**
   * Every reel, newest first.
   * @throws when the library exists but cannot be read or understood.
   */
  async list(): Promise<Reel[]> {
    const { reels } = await this.#read();
    return reels.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  }

  async get(id: string): Promise<Reel | null> {
    if (!isId(id)) return null;
    return (await this.#read()).reels.find((reel) => reel.id === id) ?? null;
  }

  /** The reel of a video, by the path it was rendered to. */
  async find(file: string): Promise<Reel | null> {
    return this.get(idOf(resolve(file)));
  }

  /**
   * Puts a video in the library. A video at the same path takes the place of
   * the earlier one but keeps its favorite mark and tags.
   * @throws a `ZodError` when the reel is not valid.
   */
  async add(reel: Omit<Reel, "id" | "favorite" | "tags">): Promise<Reel> {
    const file = resolve(reel.file);
    const id = idOf(file);
    const entry = Reel.parse({ ...reel, file, id, favorite: false, tags: [] });
    return this.#change(async (reels) => {
      const old = reels.find((other) => other.id === id);
      const added = old ? { ...entry, favorite: old.favorite, tags: old.tags } : entry;
      await rm(this.#posterFile(id), { force: true });
      return { reels: [added, ...reels.filter((other) => other !== old)], result: added };
    });
  }

  /**
   * Changes what a person may change about a reel.
   * @returns the reel as it is now, or null when there is none.
   * @throws a `ZodError` when the change is not allowed.
   */
  async update(id: string, patch: ReelPatch): Promise<Reel | null> {
    const clean = cleanPatch(patch);
    if (!isId(id)) return null;
    return this.#change(async (reels) => {
      const old = reels.find((reel) => reel.id === id);
      if (!old) return { result: null };
      const updated = { ...old, ...clean };
      return { reels: reels.map((reel) => (reel === old ? updated : reel)), result: updated };
    });
  }

  /**
   * Notes that a reel was uploaded somewhere.
   * @param reel the reel as it was when the upload began.
   * @returns the reel as it is now, or null when it is gone or was rendered anew since.
   */
  async addPublication(reel: Reel, publication: Publication): Promise<Reel | null> {
    return this.#change(async (reels) => {
      const old = reels.find((other) => other.id === reel.id);
      if (!old || !isSameVideo(old, reel)) return { result: null };
      const updated = Reel.parse({ ...old, published: [...(old.published ?? []), publication] });
      return { reels: reels.map((other) => (other === old ? updated : other)), result: updated };
    });
  }

  /**
   * Takes a reel out of the library, and with `file` also deletes the video.
   * @returns whether there was such a reel.
   * @throws when the video cannot be deleted. The reel then stays.
   */
  async remove(id: string, options: { file?: boolean } = {}): Promise<boolean> {
    if (!isId(id)) return false;
    return this.#change(async (reels) => {
      const old = reels.find((reel) => reel.id === id);
      if (!old) return { result: false };
      if (options.file) {
        await unlink(old.file).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
      await rm(this.#posterFile(id), { force: true });
      return { reels: reels.filter((reel) => reel !== old), result: true };
    });
  }

  /**
   * A still picture of a reel, made the first time someone asks for it.
   * @returns the path of a JPEG, or null when the video is gone or unreadable.
   */
  async poster(id: string): Promise<string | null> {
    if (!isId(id)) return null;
    const running = this.#drawing.get(id);
    if (running) return running;
    const drawing = this.#draw(id).finally(() => this.#drawing.delete(id));
    this.#drawing.set(id, drawing);
    return drawing;
  }

  #posterFile(id: string): string {
    return join(this.#posters, `${id}.jpg`);
  }

  /**
   * Finds or makes a poster. The picture is put in place under the lock and
   * only if the reel is still the same, so one taken from an earlier rendering
   * never ends up next to a newer one. If the reel changed, it starts over.
   */
  async #draw(id: string): Promise<string | null> {
    const reel = await this.get(id);
    if (!reel || !(await isFile(reel.file))) return null;
    const poster = this.#posterFile(id);
    if (await isFile(poster)) return poster;
    await mkdir(this.#posters, { recursive: true });
    const draft = join(this.#posters, `${id}.${randomUUID()}.tmp`);
    try {
      const isDrawn = await saveFrame(reel.file, reel.seconds * 0.6, draft);
      const isCurrent = await this.#change(async (reels) => {
        const now = reels.find((other) => other.id === id);
        const same = now !== undefined && isSameVideo(now, reel);
        if (same && isDrawn) await rename(draft, poster);
        return { result: same };
      });
      if (isCurrent) return isDrawn ? poster : null;
    } finally {
      await rm(draft, { force: true });
    }
    return this.#draw(id);
  }

  /**
   * The reels on disk, in the order they are stored.
   * @throws naming the file when it is broken. It is never treated as empty,
   * since the next change would then wipe it. Fields that are not known here
   * come separately, so that they are saved again but never shown to anyone.
   */
  async #read(): Promise<{ reels: Reel[]; unknown: Unknown }> {
    const text = await readFile(this.#file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (text === null) return { reels: [], unknown: { library: {}, reels: new Map() } };
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error(`${this.#file} is not valid JSON`);
    }
    const library = Library.safeParse(value);
    if (!library.success) throw new Error(`${this.#file} is not a valid library\n${z.prettifyError(library.error)}`);
    const { reels } = library.data;
    const raw = (value as { reels: unknown[] }).reels;
    return {
      reels,
      unknown: {
        library: beyond(value, Library.shape),
        reels: new Map(reels.map((reel, index) => [reel.id, { reel, fields: beyond(raw[index], Reel.shape) }])),
      },
    };
  }

  /**
   * Runs a change on the current reels, after every earlier change. The list
   * is saved only when the change returns one. A change may run again if the
   * lock was lost on the way, so repeating it must do no harm.
   */
  #change<T>(change: (reels: Reel[]) => Promise<{ reels?: Reel[]; result: T }>): Promise<T> {
    const turn = this.#queue.then(async () => {
      for (;;) {
        const outcome = await this.#locked(async (isMine) => {
          const { reels: current, unknown } = await this.#read();
          const { reels, result } = await change(current);
          return reels && !(await this.#save(reels, unknown, isMine)) ? LOST : result;
        });
        if (outcome !== LOST) return outcome as T;
      }
    });
    this.#queue = turn.catch(() => {});
    return turn;
  }

  /**
   * Replaces the library in one step. Unknown fields of a reel are saved with
   * it, unless it was rendered anew, as they were about the earlier video.
   * @returns false, with nothing changed, when the lock is no longer ours.
   */
  async #save(reels: Reel[], unknown: Unknown, isMine: () => Promise<boolean>): Promise<boolean> {
    const whole = reels.map((reel) => {
      const known = unknown.reels.get(reel.id);
      return known && isSameVideo(known.reel, reel) ? { ...reel, ...known.fields } : reel;
    });
    const draft = `${this.#file}.${randomUUID()}.tmp`;
    try {
      await writeFile(draft, JSON.stringify({ v: 1, ...unknown.library, reels: whole }, null, 2) + "\n");
      if (!(await isMine())) return false;
      await rename(draft, this.#file);
      return true;
    } finally {
      await rm(draft, { force: true });
    }
  }

  /**
   * Runs a task while holding the lock file. The file holds a token of its
   * owner, so an owner that was taken for dead can tell that it lost the lock.
   * @throws when the lock stays taken for too long.
   */
  async #locked<T>(task: (isMine: () => Promise<boolean>) => Promise<T>): Promise<T> {
    const token = randomUUID();
    const isMine = async () => (await readFile(this.#lock, "utf8").catch(() => null)) === token;
    await mkdir(this.#home, { recursive: true });
    const deadline = Date.now() + LOCK_WAIT;
    while (!(await this.#take(token))) {
      if (Date.now() > deadline) throw new Error(`the library is busy; if nothing else is running, delete ${this.#lock}`);
      await sleep(LOCK_RETRY);
    }
    try {
      return await task(isMine);
    } finally {
      if (await isMine()) await rm(this.#lock, { force: true });
    }
  }

  /** Tries once to create the lock file, and clears away one that was left behind. */
  async #take(token: string): Promise<boolean> {
    try {
      await writeFile(this.#lock, token, { flag: "wx" });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const taken = await stat(this.#lock).catch(() => null);
    if (taken && Date.now() - taken.mtimeMs > LOCK_STALE) await rm(this.#lock, { force: true });
    return false;
  }
}

/** Prepares a reel for the web app, which learns the name of the file but not where it is, and not which session it shows. */
export async function toView(reel: Reel): Promise<ReelView> {
  const { file, storyboard, ...rest } = reel;
  return { ...rest, name: basename(file), missing: !(await isFile(file)), versioned: storyboard !== undefined };
}
