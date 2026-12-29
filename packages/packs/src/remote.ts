import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PackIndex, type PackListing } from "@atogaki/schema";

/** Where the list of published packs is. `ATOGAKI_PACKS` names another one, such as a file while it is being worked on. */
export const indexAddress = (): string => process.env.ATOGAKI_PACKS ?? "https://afterharness.github.io/atogaki-packs/index.json";

/** How long to wait for an answer that has not started. */
const PATIENCE = 30_000;

/**
 * Asks for an address, whatever the answer is.
 * @throws naming the host, when there is no answer.
 */
export function reach(address: string, options: RequestInit = {}): Promise<Response> {
  return fetch(address, { signal: AbortSignal.timeout(PATIENCE), ...options }).catch((error: Error) => {
    throw new Error(`could not reach ${new URL(address).host}: ${error.cause instanceof Error ? error.cause.message : error.message}`);
  });
}

/**
 * Reads an address, or a file when it is a `file:` one.
 * @throws in words that tell a missing network from a missing file.
 */
export async function load(address: string): Promise<Buffer> {
  if (address.startsWith("file:")) return readFile(fileURLToPath(address));
  const response = await reach(address);
  if (!response.ok) throw new Error(`could not download ${address}: the answer was ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * The published packs, by name. Besides this and `download`, Atogaki itself only
 * asks the network for its own updates, and only when told to. None of it says
 * anything about the person or their work.
 * @throws when the list cannot be reached or understood.
 */
export async function readIndex(): Promise<PackListing[]> {
  const text = (await load(indexAddress())).toString("utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`the list of packs at ${indexAddress()} is not valid JSON`);
  }
  const result = PackIndex.safeParse(value);
  if (!result.success) throw new Error("the list of packs is in a form that this version does not know; update Atogaki with: atogaki update");
  return result.data.packs.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Downloads the archive of a published pack. `install` checks that it is the right one. */
export const download = (pack: PackListing): Promise<Buffer> => load(pack.archive);
