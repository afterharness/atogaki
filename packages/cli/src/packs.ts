import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { compareVersions, download, included, install, installed, listPacks, locatePack, readIndex, remove, type LocalPack } from "@atogaki/packs";
import { buildPack } from "@atogaki/render";
import { apiProblem, type PackListing } from "@atogaki/schema";

type Say = (text?: string) => void;

const kilobytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} kB`;

/** Finds a pack in the published list. @throws naming those that sound alike, when it is not there. */
function published(name: string, packs: PackListing[]): PackListing {
  const pack = packs.find((item) => item.name === name);
  if (pack) return pack;
  const close = packs.filter((item) => item.name.includes(name) || name.includes(item.name)).map((item) => item.name);
  throw new Error(`there is no published pack "${name}"${close.length > 0 ? `; did you mean ${close.join(" or ")}?` : "; see all with: atogaki pack search"}`);
}

/** Lists the published packs that have all of the words in their name, description, or author. */
export async function searchPacks(words: string[], say: Say): Promise<void> {
  const [packs, local] = await Promise.all([readIndex(), listPacks()]);
  const found = packs.filter((pack) => {
    const text = `${pack.name} ${pack.description} ${pack.author}`.toLowerCase();
    return words.every((word) => text.includes(word.toLowerCase()));
  });
  const width = Math.max(0, ...found.map((pack) => pack.name.length));
  for (const pack of found) {
    const have = local.find((item) => item.name === pack.name);
    say(`${pack.name.padEnd(width)}  ${pack.description}`);
    say(`${" ".repeat(width)}  ${pack.version} by ${pack.author}, ${pack.license}${have ? `  ·  ${have.from}` : ""}`);
  }
  if (found.length === 0) say(words.length > 0 ? "No published pack matches that." : "There are no published packs yet.");
  else say("Get one with: atogaki pack install <name>");
}

async function installListed(pack: PackListing, say: Say): Promise<void> {
  const problem = apiProblem(pack.api);
  if (problem) throw new Error(`${pack.name} cannot be installed: ${problem}`);
  const { name, version } = await install(await download(pack), pack);
  say(`Installed ${name} ${version} by ${pack.author}, ${kilobytes(pack.bytes)}`);
}

/** Installs published packs by name, and archives by their path. */
export async function installPacks(names: string[], say: Say): Promise<void> {
  if (names.length === 0) throw new Error("name the packs to install; see them with: atogaki pack search");
  const isArchive = (name: string) => name.endsWith(".tgz");
  const packs = names.every(isArchive) ? [] : await readIndex();
  // All names are looked up first, so that a typing mistake in one leaves nothing half done.
  const wanted = names.map((name) => (isArchive(name) ? name : published(name, packs)));
  let last = "";
  for (const item of wanted) {
    if (typeof item === "string") {
      const pack = await install(await readFile(resolve(item)));
      say(`Installed ${pack.name} ${pack.version} from ${item}`);
      last = pack.name;
    } else {
      await installListed(item, say);
      last = item.name;
    }
  }
  say(`Use it with: atogaki plan latest --pack ${last}`);
}

/** Lists the packs on this computer, and where they are, as their code is there to read and change. */
export async function printPacks(say: Say): Promise<void> {
  const packs = await listPacks();
  const width = Math.max(4, ...packs.map((pack) => pack.name.length));
  say(`${"core".padEnd(width)}  part of Atogaki`);
  for (const pack of packs) say(`${pack.name.padEnd(width)}  ${pack.version}  ${pack.from}  ${pack.dir}`);
}

/** Installs the newer versions of these packs, or of all there are. */
export async function updatePacks(names: string[], say: Say): Promise<void> {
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
      say(`Kept ${pack.name} ${pack.version}: for ${listed.version}, ${problem}`);
      continue;
    }
    await installListed(listed, say);
    changed++;
  }
  if (changed === 0) say("There is nothing to update.");
}

/** Deletes installed packs. Those that came with Atogaki stay. */
export async function removePacks(names: string[], say: Say): Promise<void> {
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
    say(`Removed ${name}${left ? `; the one that came with Atogaki, ${left.version}, is used again` : ""}`);
  }
}

/** Writes the archive of a pack, for publishing it or passing it on. */
export async function writePack(name: string, folder: string, say: Say): Promise<void> {
  const { archive, release } = await buildPack(name);
  const file = join(resolve(folder), `${release.name}-${release.version}.tgz`);
  await mkdir(resolve(folder), { recursive: true });
  await writeFile(file, archive);
  say(`${file}  ·  ${kilobytes(release.bytes)}`);
  say(`Anyone can install it with: atogaki pack install ${release.name}-${release.version}.tgz`);
}
