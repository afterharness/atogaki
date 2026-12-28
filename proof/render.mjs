import { cp, mkdir, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Renders the hand-written proof reel.
 *
 * The composition is assembled in `reels/.proof` because HyperFrames expects
 * fonts and GSAP next to `index.html`, and neither belongs in git. Extra
 * arguments are passed on, so `node proof/render.mjs check` audits the page
 * and `node proof/render.mjs` renders it.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const work = join(root, "reels", ".proof");
const modules = join(root, "node_modules");

await rm(work, { recursive: true, force: true });
await mkdir(join(work, "assets"), { recursive: true });
await cp(join(here, "index.html"), join(work, "index.html"));
for (const file of [
  "gsap/dist/gsap.min.js",
  "@fontsource/archivo-black/files/archivo-black-latin-400-normal.woff2",
  "@fontsource/archivo/files/archivo-latin-600-normal.woff2",
  "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2",
]) {
  await cp(join(modules, file), join(work, "assets", file.split("/").at(-1)));
}

const extra = process.argv.slice(2);
const args = extra.length > 0 ? extra : ["render", "-o", join(root, "reels", "proof.mp4")];
const result = spawnSync(join(modules, ".bin", "hyperframes"), args, {
  cwd: work,
  stdio: "inherit",
  env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1" },
});
process.exit(result.status ?? 1);
