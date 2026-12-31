import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PackIndex, type PackListing } from "@atogaki/schema";

/** Where the list of published packs is. `ATOGAKI_PACKS` names another one, such as a file while it is being worked on. */
export const indexAddress = (): string => process.env.ATOGAKI_PACKS ?? "https://afterharness.github.io/atogaki-packs/index.json";

/** How long to wait for an answer, unless whoever asks gives up before. */
const PATIENCE = 30_000;

/**
 * Asks for an address, whatever the answer is.
 * @param options.signal gives up on it, if that is before the usual time.
 * @throws naming the host, when there is no answer.
 */
export function reach(address: string, options: RequestInit = {}): Promise<Response> {
  const signals = [AbortSignal.timeout(PATIENCE), ...(options.signal ? [options.signal] : [])];
  return fetch(address, { ...options, signal: AbortSignal.any(signals) }).catch((error: Error) => {
    throw new Error(`could not reach ${new URL(address).host}: ${error.cause instanceof Error ? error.cause.message : error.message}`);
  });
}

/**
 * Reads an address, or a file when it is a `file:` one.
 * @throws in words that tell a missing network from a missing file.
 */
export async function load(address: string, signal?: AbortSignal): Promise<Buffer> {
  if (address.startsWith("file:")) return readFile(fileURLToPath(address));
  const response = await reach(address, signal ? { signal } : {});
  if (!response.ok) throw new Error(`could not download ${address}: the answer was ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * The published packs, by name. Besides this and `download`, Atogaki itself only
 * asks the network for its own updates and its add-on, and only when told to. None of it says
 * anything about the person or their work.
 * @throws when the list cannot be reached or understood.
 */
export async function readIndex(signal?: AbortSignal): Promise<PackListing[]> {
  const text = (await load(indexAddress(), signal)).toString("utf8");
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
export const download = (pack: PackListing, signal?: AbortSignal): Promise<Buffer> => load(pack.archive, signal);
