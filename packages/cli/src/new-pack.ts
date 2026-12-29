import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { packageDir } from "@atogaki/render";
import { PACK_API } from "@atogaki/schema";
import { THEMES } from "@atogaki/stage";

/**
 * The guide to writing packs. It is part of the agent skill, so that agents and
 * people read the same one, and it comes with every installation.
 */
export const guide = (): string => resolve(import.meta.dirname, "../../../skills/atogaki/references/pack-api.md");

/** The source of the core pack, which is there to learn from. Installed packs come with theirs too. */
export const examples = (): string => join(packageDir("@atogaki/pack-core"), "src");

/** The code of a new pack: one animation, short enough to be replaced. */
const code = (name: string) => `import { defineAnimation, definePack, easeOut, fade, part, ring, terminal } from "@atogaki/stage";

/** A failing command sends rings out from the agent. */
const shockwave = defineAnimation({
  id: "${name}/shockwave",
  handles: "run",
  when: { ok: false },
  draw(g, { p, out, data, agent, scene, theme }) {
    const { bad } = theme.colors;
    for (const delay of [0, 0.12, 0.24]) {
      const k = part(p, 0.3 + delay, 0.75 + delay);
      if (k > 0) ring(g, agent, 700 * easeOut(k), 6 + 22 * (1 - k), fade(bad, (1 - k) * (1 - out)));
    }
    const lines = p < 0.35 ? [] : data.output.slice(0, 2).map((text) => ({ text, color: bad }));
    terminal(g, scene, data.command, part(p, 0, 0.25), { alpha: 1 - out, lines, ...(p < 0.35 ? {} : { mark: bad }) });
  },
  affect: ({ p }) => ({ shake: 14 * part(p, 0.3, 0.34) * (1 - part(p, 0.36, 0.7)) }),
});

export default definePack({ id: "${name}", name: "${name}", animations: [shockwave] });
`;

/**
 * Writes a small pack that works, as a start for a new one: an animation, a
 * theme, and settings that let an editor or \`tsc\` check it in any folder.
 *
 * Those settings point at this installation, so they are kept out of git.
 *
 * @returns the folder, the pack's name, and the files in it.
 * @throws when the folder already has something in it.
 */
export async function newPack(folder: string): Promise<{ dir: string; name: string; files: string[] }> {
  const dir = resolve(folder);
  const name = basename(dir).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[._-]+|-+$/g, "");
  if (!name) throw new Error(`"${folder}" does not make a name for a pack; use letters and digits`);
  const existing = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  if (existing.length > 0) throw new Error(`${dir} is not empty`);
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const files: Record<string, string> = {
    "package.json": json({
      name,
      version: "0.1.0",
      type: "module",
      atogaki: { api: PACK_API, entry: "index.js", theme: "theme.json", animations: { run: ["shockwave"] } },
    }),
    "index.js": code(name),
    "theme.json": json({ ...THEMES.dawn, id: name }),
    "tsconfig.json": json({
      compilerOptions: {
        target: "ES2023", lib: ["ES2023", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "Bundler",
        strict: true, allowJs: true, checkJs: true, noEmit: true, skipLibCheck: true, types: [],
        paths: { "@atogaki/stage": [join(packageDir("@atogaki/stage"), "dist", "index.d.ts")] },
      },
      include: ["**/*.js", "**/*.ts"],
    }),
    ".gitignore": "node_modules/\ntsconfig.json\n",
  };
  await mkdir(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text);
  return { dir, name, files: Object.keys(files) };
}
