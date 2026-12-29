/**
 * Gets the packs that come with Atogaki, as packages/packs/included.json pins
 * them, and puts them in packages/packs/included. Those that are there already
 * are left alone, so it needs no network most of the time.
 *
 *   node scripts/fetch-packs.mjs                  a pack that cannot be had is left out, with a warning
 *   node scripts/fetch-packs.mjs --strict         ... is an error. For releases
 *   node scripts/fetch-packs.mjs --from <folder>  takes the archives from a folder, and does not check them against the pins
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { place } from "../packages/packs/dist/index.js";

const RELEASES = "https://github.com/afterharness/atogaki-packs/releases/download";

const { values } = parseArgs({ options: { strict: { type: "boolean" }, from: { type: "string" } } });
const root = join(import.meta.dirname, "../packages/packs");
const pins = JSON.parse(await readFile(join(root, "included.json"), "utf8"));
const dir = join(root, "included");
const done = join(dir, ".sums.json");
const sums = await readFile(done, "utf8").then(JSON.parse, () => ({}));

async function archiveOf(name, version) {
  const file = `${name}-${version}.tgz`;
  if (values.from) return readFile(join(values.from, file));
  const response = await fetch(`${RELEASES}/${name}-${version}/${file}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${response.url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

await mkdir(dir, { recursive: true });
for (const [name, { version, sha256 }] of Object.entries(pins)) {
  if (!values.from && sums[name] === sha256) continue;
  try {
    await place(await archiveOf(name, version), dir, values.from ? undefined : { name, version, sha256 });
    // What came from a folder is not what is pinned, so the next run without one replaces it.
    sums[name] = values.from ? "" : sha256;
    console.log(`Included ${name} ${version}`);
  } catch (error) {
    if (values.strict) throw error;
    console.warn(`Left out ${name} ${version}: ${error.message}`);
  }
}
await writeFile(done, JSON.stringify(sums));
