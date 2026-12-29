import { realpathSync } from "node:fs";
import { sep } from "node:path";
import type { Plugin } from "esbuild";
import { packageDir } from "./pack.js";

/**
 * Keeps the imports of packs to their own folders, npm packages, and what
 * Atogaki provides.
 *
 * An import can name any file, and text or JSON goes into the page as it is.
 * So without this, a pack from someone else could put a file of the person who
 * uses it into their film. Links are followed before esbuild asks.
 */
export function fence(packs: string[]): Plugin {
  const folders = [...packs, packageDir("@atogaki/stage"), packageDir("@atogaki/schema")].map((dir) => realpathSync(dir) + sep);
  return {
    name: "fence",
    setup(build) {
      build.onLoad({ filter: /.*/, namespace: "file" }, ({ path }) => {
        if (path.includes(`${sep}node_modules${sep}`) || folders.some((folder) => path.startsWith(folder))) return undefined;
        return { errors: [{ text: `a pack imports ${path}, but it can only use files in its own folder` }] };
      });
    },
  };
}
