import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { compareVersions, download, included, install, installed, listPacks, locatePack, readIndex, remove, type LocalPack } from "@atogaki/packs";
import { buildPack } from "@atogaki/render";
import { apiProblem, type PackListing } from "@atogaki/schema";
import type { Output } from "./output.js";

const kilobytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} kB`;

/** Finds a pack in the published list. @throws naming those that sound alike, when it is not there. */
function published(name: string, packs: PackListing[]): PackListing {
  const pack = packs.find((item) => item.name === name);
  if (pack) return pack;
  const close = packs.filter((item) => item.name.includes(name) || name.includes(item.name)).map((item) => item.name);
  throw new Error(`there is no published pack "${name}"${close.length > 0 ? `; did you mean ${close.join(" or ")}?` : "; see all with: atogaki pack search"}`);
}

/** Lists the published packs that have all of the words in their name, description, or author. */
export async function searchPacks(words: string[], out: Output): Promise<void> {
  const [packs, local] = await Promise.all([readIndex(), listPacks()]);
  const found = packs.filter((pack) => {
    const text = `${pack.name} ${pack.description} ${pack.author}`.toLowerCase();
    return words.every((word) => text.includes(word.toLowerCase()));
  });
  if (found.length === 0) {
    out.note(words.length > 0 ? "No published pack matches that." : "There are no published packs yet.");
    return;
  }
  out.published(found.map((pack) => ({ pack, have: local.find((item) => item.name === pack.name)?.from })));
  out.next("Get one with", "atogaki pack install <name>");
}

/** Downloads and installs a published pack. @throws when it does not work here. */
async function fetchListed(pack: PackListing, signal?: AbortSignal): Promise<LocalPack> {
  const problem = apiProblem(pack.api);
  if (problem) throw new Error(`${pack.name} cannot be installed: ${problem}`);
  return install(await download(pack, signal), pack);
}

const installedText = ({ name, version, author, bytes }: PackListing) => `Installed ${name} ${version} by ${author}, ${kilobytes(bytes)}`;

async function installListed(pack: PackListing, out: Output): Promise<void> {
  await fetchListed(pack);
  out.done(installedText(pack));
}

/**
 * Lets the person look through the packs on this computer and the published
 * ones, and install some. What they installed is told once the list is gone.
 * Whatever is still being downloaded then is given up on, as Atogaki could not
 * end before it otherwise.
 */
export async function browsePacks(out: Output): Promise<void> {
  const closed = new AbortController();
  const got: PackListing[] = [];
  try {
    await out.browse(await listPacks(), {
      published: () => readIndex(closed.signal),
      async install(pack) {
        const local = await fetchListed(pack, closed.signal);
        got.push(pack);
        return local;
      },
    });
  } finally {
    closed.abort();
    for (const pack of got) out.done(installedText(pack));
  }
}

/** Installs published packs by name, and archives by their path. */
export async function installPacks(names: string[], out: Output): Promise<void> {
  if (names.length === 0) throw new Error("name the packs to install; see them with: atogaki pack search");
  const isArchive = (name: string) => name.endsWith(".tgz");
  const packs = names.every(isArchive) ? [] : await readIndex();
  // All names are looked up first, so that a typing mistake in one leaves nothing half done.
  const wanted = names.map((name) => (isArchive(name) ? name : published(name, packs)));
  let last = "";
  for (const item of wanted) {
    if (typeof item === "string") {
      const pack = await install(await readFile(resolve(item)));
      out.done(`Installed ${pack.name} ${pack.version} from ${item}`);
      last = pack.name;
    } else {
      await installListed(item, out);
      last = item.name;
    }
  }
  out.next("Use it with", `atogaki plan latest --pack ${last}`);
}

/** How long the list of packs on this computer waits for the published ones, in milliseconds. */
const BRIEF = 5_000;

/**
 * Lists the packs on this computer, and where they are, as their code is there
 * to read and change. After them come the published ones that are not here
 * yet. Without a network there is only a note in their place, since what is on
 * this computer is the answer either way.
 */
export async function printPacks(out: Output): Promise<void> {
  const local = await listPacks();
  out.packs(local);
  let packs: PackListing[];
  try {
    packs = await readIndex(AbortSignal.timeout(BRIEF));
  } catch (error) {
    out.note(`The packs that you could install are not shown: ${(error as Error).message}`);
    return;
  }
  const others = packs.filter(({ name }) => !local.some((pack) => pack.name === name));
  if (others.length === 0) return;
  out.available(others);
  out.next("Get one with", "atogaki pack install <name>");
}

/** Installs the newer versions of these packs, or of all there are. */
export async function updatePacks(names: string[], out: Output): Promise<void> {
  const [local, packs] = await Promise.all([listPacks(), readIndex()]);
  const chosen = names.length === 0 ? local : names.map((name) => {
    const pack = local.find((item) => item.name === name);
    if (!pack) throw new Error(`${name} is not on this computer; get it with: atogaki pack install ${name}`);
    return pack;
  });
  let changed = 0;
  for (const pack of chosen) {
    const listed = packs.find((item) => item.name === pack.name);
    if (!listed || compareVersions(listed.version, pack.version) <= 0) continue;
    const problem = apiProblem(listed.api);
    if (problem) {
      out.note(`Kept ${pack.name} ${pack.version}: for ${listed.version}, ${problem}`);
      continue;
    }
    await installListed(listed, out);
    changed++;
  }
  if (changed === 0) out.done("There is nothing to update.");
}

/** Deletes installed packs. Those that came with Atogaki stay. */
export async function removePacks(names: string[], out: Output): Promise<void> {
  if (names.length === 0) throw new Error("name the packs to remove; see them with: atogaki pack list");
  const [mine, ours] = await Promise.all([installed(), included()]);
  const has = (packs: LocalPack[], name: string) => packs.some((pack) => pack.name === name);
  for (const name of names) {
    if (has(mine, name)) continue;
    throw new Error(name === "core" || has(ours, name) ? `${name} came with Atogaki, and cannot be removed` : `${name} is not installed`);
  }
  for (const name of names) {
    await remove(name);
    const left = await locatePack(name);
    out.done(`Removed ${name}${left ? `; the one that came with Atogaki, ${left.version}, is used again` : ""}`);
  }
}

/** Writes the archive of a pack, for publishing it or passing it on. */
export async function writePack(name: string, folder: string, out: Output): Promise<void> {
  const { archive, release } = await buildPack(name);
  const file = join(resolve(folder), `${release.name}-${release.version}.tgz`);
  await mkdir(resolve(folder), { recursive: true });
  await writeFile(file, archive);
  out.line(`${file}  ·  ${kilobytes(release.bytes)}`);
  out.next("Anyone can install it with", `atogaki pack install ${release.name}-${release.version}.tgz`);
}
