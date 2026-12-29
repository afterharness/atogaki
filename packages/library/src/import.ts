import { readdir, stat } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import type { Catalog } from "./catalog.js";
import { probe } from "./media.js";
import type { Reel } from "./reel.js";

/** Packs that come with Atogaki, which file names often mention. */
const PACKS = ["core", "arcade", "blueprint", "terminal"];

/** Words that say nothing about a video by themselves. */
const GENERIC = ["pack", "reel", "video", "film", "demo", "sample", "test", "the", "a"];

/** What came of an import. */
export interface ImportResult {
  added: Reel[];
  /** Files that were left out, with the reason in words for the user. */
  skipped: { file: string; reason: string }[];
}

const isVideo = (file: string) => [".mp4", ".gif"].includes(extname(file).toLowerCase());

/**
 * Reads a title and a pack from a file name, as in
 * `arcade-side-scroller-core.mp4`. The pack is the last word that names one.
 * At the end of the name it is left out of the title, unless too little would
 * remain to tell what the video is.
 */
function fromName(file: string): { title: string; pack: string | null } {
  const name = basename(file, extname(file));
  let words = name.split(/[-_\s]+/).filter(Boolean);
  const pack = words.map((word) => word.toLowerCase()).findLast((word) => PACKS.includes(word)) ?? null;
  if (words.length > 1 && words.at(-1)?.toLowerCase() === "1x1") words = words.slice(0, -1);
  const rest = words.slice(0, -1);
  const isClear = rest.some((word) => !GENERIC.includes(word.toLowerCase()));
  if (isClear && words.at(-1)?.toLowerCase() === pack) words = rest;
  const title = (words.join(" ") || name).slice(0, 200);
  return { title: title.charAt(0).toUpperCase() + title.slice(1), pack };
}

/** The videos directly inside a folder, by name. Hidden files are not meant to be seen. */
async function videosIn(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const names = entries.filter((entry) => !entry.isDirectory() && !entry.name.startsWith(".") && isVideo(entry.name)).map((entry) => entry.name);
  return names.sort().map((name) => join(folder, name));
}

/**
 * Adds videos that were rendered before there was a library. A folder stands
 * for the videos directly inside it. A file that cannot be added does not stop
 * the others.
 * @throws when the library itself cannot be read or written.
 */
export async function importReels(catalog: Catalog, paths: string[], options: { pack?: string } = {}): Promise<ImportResult> {
  const result: ImportResult = { added: [], skipped: [] };
  const skip = (file: string, reason: string) => result.skipped.push({ file, reason });
  const known = new Set((await catalog.list()).map((reel) => reel.file));

  const importFile = async (file: string) => {
    if (known.has(file)) return skip(file, "already in the library");
    if (!isVideo(file)) return skip(file, "not an .mp4 or .gif file");
    let found;
    try {
      found = { ...(await probe(file)), created: (await stat(file)).mtime.toISOString() };
    } catch (error) {
      return skip(file, error instanceof Error ? error.message : String(error));
    }
    const { title, pack } = fromName(file);
    const unknown = { with: [], theme: null, cut: null, tier: null, mode: null, harness: null, commit: null, work: null, beats: [] };
    result.added.push(await catalog.add({ ...unknown, ...found, file, title, pack: options.pack ?? pack }));
    known.add(file);
  };

  for (const path of paths.map((path) => resolve(path))) {
    const found = await stat(path).catch(() => null);
    if (!found) {
      skip(path, "not found");
      continue;
    }
    const files = found.isDirectory() ? await videosIn(path).catch(() => null) : [path];
    if (!files) skip(path, "the folder cannot be read");
    for (const file of files ?? []) await importFile(file);
  }
  return result;
}
