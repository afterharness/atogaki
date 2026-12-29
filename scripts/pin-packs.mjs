/** Pins the packs that come with Atogaki to their newest published versions. */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readIndex } from "../packages/packs/dist/index.js";
import { PACK_API } from "../packages/schema/dist/index.js";

const file = join(import.meta.dirname, "../packages/packs/included.json");
const pins = JSON.parse(await readFile(file, "utf8"));
const packs = await readIndex();
for (const name of Object.keys(pins)) {
  const pack = packs.find((item) => item.name === name);
  if (!pack) throw new Error(`${name} is not published`);
  if (pack.api !== PACK_API) throw new Error(`${name} ${pack.version} is for pack API ${pack.api}, and this is ${PACK_API}`);
  console.log(`${name} ${pins[name].version} -> ${pack.version}`);
  pins[name] = { version: pack.version, sha256: pack.sha256 };
}
await writeFile(file, `${JSON.stringify(pins, null, 2)}\n`);
