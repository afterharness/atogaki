/**
 * Tests every published pack that works with this pack API with this checkout. Packs live
 * in a repo of their own, so nothing else tells when a change here breaks one.
 *
 * Names as arguments limit it to those packs. Takes a few minutes per pack.
 */
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readIndex } from "../packages/packs/dist/index.js";
import { apiProblem } from "../packages/schema/dist/index.js";

const names = process.argv.slice(2);
const packs = (await readIndex()).filter((pack) => apiProblem(pack.api) === null && (names.length === 0 || names.includes(pack.name)));
const home = await mkdtemp(join(tmpdir(), "atogaki-published-"));
const atogaki = (...args) =>
  spawnSync(process.execPath, [join(import.meta.dirname, "../packages/cli/bin/atogaki.js"), ...args], { stdio: "inherit", env: { ...process.env, ATOGAKI_HOME: home } }).status === 0;
const broken = [];
try {
  for (const { name, version } of packs) {
    console.log(`\n${name} ${version}`);
    if (!atogaki("pack", "install", name) || !atogaki("pack", "test", name)) broken.push(name);
  }
} finally {
  await rm(home, { recursive: true, force: true });
}
console.log(broken.length > 0 ? `\nBroken: ${broken.join(", ")}` : `\n${packs.length} published packs work`);
process.exitCode = broken.length > 0 ? 1 : 0;
