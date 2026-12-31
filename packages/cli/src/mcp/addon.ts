import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { home } from "@atogaki/library";

/** The parts of the SDK that the server is made with. */
export type Sdk = typeof import("@modelcontextprotocol/server") & Pick<typeof import("@modelcontextprotocol/server/stdio"), "serveStdio">;

/** What to download: a list of packages with their exact versions and checksums. */
const WANTED = join(import.meta.dirname, "../../addon");

const LOCK = "package-lock.json";

/**
 * Where the add-on is. It is not with the program, which every update replaces
 * as a whole.
 */
const place = () => join(home(), "mcp");

/** Puts the packages that a folder asks for into that folder. */
export type Installer = (dir: string) => Promise<void>;

/**
 * Runs npm in a folder: the one that belongs to the Node that is running, which
 * an installed Atogaki brings along, or else the one on the PATH. The checksums
 * in the list decide what is accepted, and no package gets to run anything.
 */
const npm: Installer = async (dir) => {
  const own = join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js");
  const args = ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier", "--loglevel=error", "--cache", join(dir, ".npm")];
  const [command, first] = existsSync(own) ? [process.execPath, [own]] : ["npm", []];
  await promisify(execFile)(command, [...first, ...args], { cwd: dir }).catch((error: Error & { stderr?: string }) => {
    throw new Error(`the MCP add-on could not be downloaded, so nothing was changed\n${(error.stderr || error.message).trim()}`);
  });
  await rm(join(dir, ".npm"), { recursive: true, force: true });
};

/** Whether the add-on is there, and is the one that this version of Atogaki works with. */
export async function addonState(): Promise<"ready" | "outdated" | "missing"> {
  const [mine, wanted] = await Promise.all([place(), WANTED].map((dir) => readFile(join(dir, LOCK), "utf8").catch(() => null)));
  if (mine === null) return "missing";
  return mine === wanted ? "ready" : "outdated";
}

/**
 * Installs the add-on, or replaces one that belongs to another version. It is
 * only put in place once it is complete.
 * @returns the folder that it is in.
 * @throws when it cannot be had. What was there before is still there then.
 */
export async function installAddon(installer: Installer = npm): Promise<string> {
  const dir = place();
  const draft = `${dir}-${randomUUID()}`;
  try {
    await mkdir(draft, { recursive: true });
    for (const file of ["package.json", LOCK]) await cp(join(WANTED, file), join(draft, file));
    await installer(draft);
    await rm(dir, { recursive: true, force: true });
    await rename(draft, dir);
  } finally {
    await rm(draft, { recursive: true, force: true });
  }
  return dir;
}

/** Deletes the add-on. Returns whether there was one. */
export async function removeAddon(): Promise<boolean> {
  const wasThere = existsSync(place());
  await rm(place(), { recursive: true, force: true });
  return wasThere;
}

/** @throws saying how to get the add-on, when it is not there or not the right one. */
export async function loadSdk(): Promise<Sdk> {
  const state = await addonState();
  if (state === "missing") throw new Error("the MCP server is an add-on, which is not installed. Get it with: atogaki mcp install");
  if (state === "outdated") throw new Error("the MCP add-on belongs to another version of Atogaki. Get the right one with: atogaki mcp install");
  const load = createRequire(join(place(), "package.json"));
  return { ...load("@modelcontextprotocol/server"), ...load("@modelcontextprotocol/server/stdio") } as Sdk;
}
