import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { home } from "@atogaki/library";
import { PackName, PackRelease, parsePackManifest } from "@atogaki/schema";
import { unpack } from "./archive.js";

/** A pack that can be used by its name on this computer. */
export interface LocalPack {
  name: string;
  version: string;
  dir: string;
  /** Whether the person installed it, or it came with Atogaki. */
  from: "installed" | "included";
  /** What it says about itself, if anything. */
  description?: string;
}

/** Where installed packs are, each in a folder with its name. */
const installedDir = () => join(home(), "packs");

/** Where the packs are that come with Atogaki. `scripts/fetch-packs.mjs` puts them there. */
const INCLUDED = join(import.meta.dirname, "../included");

/** Orders versions such as 1.10.0, as `sort` expects. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split(".").map(Number));
  for (const at of [0, 1, 2]) {
    const difference = (left?.[at] ?? 0) - (right?.[at] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/** The packs in a folder. Anything in it that is not one, such as an unfinished installation, is left out. */
async function packsIn(dir: string, from: LocalPack["from"]): Promise<LocalPack[]> {
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const found = await Promise.all(names.map((name) => packIn(join(dir, name), name, from)));
  return found.filter((pack) => pack !== null).sort((a, b) => (a.name < b.name ? -1 : 1));
}

async function packIn(dir: string, name: string, from: LocalPack["from"]): Promise<LocalPack | null> {
  if (!PackName.safeParse(name).success) return null;
  const text = await readFile(join(dir, "package.json"), "utf8").catch(() => null);
  if (text === null) return null;
  try {
    const { version, description } = JSON.parse(text) as { version?: unknown; description?: unknown };
    return { name, version: String(version ?? "0.0.0"), dir, from, ...(typeof description === "string" ? { description } : {}) };
  } catch {
    return null;
  }
}

/** The packs that the person installed. */
export const installed = (): Promise<LocalPack[]> => packsIn(installedDir(), "installed");

/** The packs that came with Atogaki, without the core pack, which is a part of it. */
export const included = (): Promise<LocalPack[]> => packsIn(INCLUDED, "included");

/** Of an installed and an included pack with the same name, the one to use: the newer, or the person's own choice when they are equal. */
function newer(mine: LocalPack | null, ours: LocalPack | null): LocalPack | null {
  if (!mine || !ours) return mine ?? ours;
  return compareVersions(ours.version, mine.version) > 0 ? ours : mine;
}

/** Every pack that can be used by its name, by name. */
export async function listPacks(): Promise<LocalPack[]> {
  const [mine, ours] = await Promise.all([installed(), included()]);
  const names = [...new Set([...ours, ...mine].map((pack) => pack.name))];
  const named = (packs: LocalPack[], name: string) => packs.find((pack) => pack.name === name) ?? null;
  return names.map((name) => newer(named(mine, name), named(ours, name)) as LocalPack);
}

/** Finds the pack with this name, or gives null when there is none. */
export async function locatePack(name: string): Promise<LocalPack | null> {
  const [mine, ours] = await Promise.all([packIn(join(installedDir(), name), name, "installed"), packIn(join(INCLUDED, name), name, "included")]);
  return newer(mine, ours);
}

/** Installs a pack for the person who uses this computer. See `place`. */
export const install = async (archive: Buffer, expected?: Expected): Promise<LocalPack> => ({ ...(await place(archive, installedDir(), expected)), from: "installed" });

/** What is known about an archive before it is opened. */
type Expected = Pick<PackRelease, "name" | "version" | "sha256">;

/**
 * Puts a pack from its archive in place, instead of an earlier version if
 * there is one. None of its code runs, now or later, outside a rendered page.
 * @param parent the folder that gets a folder with the pack's name.
 * @param expected what the list of packs says about it. Without it, the
 * archive is taken for what it says it is.
 * @throws when the archive is another one than expected, or not a pack that works here. Nothing is changed then.
 */
export async function place(archive: Buffer, parent: string, expected?: Expected): Promise<{ name: string; version: string; dir: string }> {
  if (expected && createHash("sha256").update(archive).digest("hex") !== expected.sha256) {
    throw new Error(`the archive of ${expected.name} is damaged, or is not the one that was published`);
  }
  const files = unpack(archive);
  const text = files.get("package.json");
  if (!text) throw new Error("the archive has no package.json in it, so it is not a pack");
  const manifest = JSON.parse(text.toString("utf8")) as { name?: unknown; version?: unknown; atogaki?: unknown };
  const about = PackRelease.pick({ name: true, version: true }).safeParse(manifest);
  if (!about.success) throw new Error(`the pack cannot be installed: ${about.error.issues.map((issue) => `its ${issue.path.join(".")} ${issue.message}`).join(", and ")}`);
  const { name, version } = about.data;
  if (expected && (name !== expected.name || version !== expected.version)) {
    throw new Error(`the archive of ${expected.name} ${expected.version} has ${name} ${version} in it`);
  }
  try {
    parsePackManifest(manifest.atogaki);
  } catch (error) {
    throw new Error(`${name} cannot be installed: ${(error as Error).message}`);
  }
  await mkdir(parent, { recursive: true });
  // Names of packs cannot start with a dot, so what is left here by a crash is never taken for one.
  const work = await mkdtemp(join(parent, ".new-"));
  const dir = join(parent, name);
  try {
    for (const [path, data] of files) {
      await mkdir(dirname(join(work, "pack", path)), { recursive: true });
      await writeFile(join(work, "pack", path), data);
    }
    await rename(dir, join(work, "old")).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await rename(join(work, "pack"), dir).catch(async (error: unknown) => {
      await rename(join(work, "old"), dir).catch(() => {});
      throw error;
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return { name, version, dir };
}

/** Deletes an installed pack. False when there is none with this name. */
export async function remove(name: string): Promise<boolean> {
  const pack = await packIn(join(installedDir(), name), name, "installed");
  if (!pack) return false;
  await rm(pack.dir, { recursive: true });
  return true;
}
