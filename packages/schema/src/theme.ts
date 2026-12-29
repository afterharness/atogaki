import { z } from "zod";

const color = z.string().regex(/^#[0-9a-f]{6}$/i, "must be a color such as #1a2b3c");

/** Colors of the surroundings at one moment. */
export const Scenery = z.strictObject({
  sky: color.describe("Top of the background"),
  horizon: color.describe("Bottom of the background"),
  ground: color.describe("What the files stand on"),
  line: color.describe("Lines and marks on the ground, and quiet text"),
});
export type Scenery = z.infer<typeof Scenery>;

/**
 * A look: colors and type, as plain data. Themes never contain code, so any
 * theme can be combined with any pack.
 *
 * The scenery moves from `start` to `finish` over the whole film, so the
 * scene itself shows how far along the work is.
 */
export const Theme = z
  .strictObject({
    id: z.string().min(1),
    start: Scenery,
    finish: Scenery,
    colors: z.strictObject({
      panel: color.describe("Backing of tags, code, and commands"),
      onPanel: color,
      mutedOnPanel: color,
      agent: color.describe("The agent, and light coming from it"),
      look: color.describe("Reading and searching"),
      good: color,
      bad: color,
      files: z.array(color).min(1).describe("Files, one color per folder"),
    }),
    fonts: z.strictObject({
      display: z.string().describe("The opening prompt"),
      code: z.string().describe("Everything else: names, code, and commands. Has to be monospaced"),
    }),
    files: z
      .array(z.strictObject({ family: z.string(), weight: z.number().int().min(1).max(1000), file: z.string() }))
      .describe("Font files, as npm paths or paths from the folder the theme is in. Text is drawn in the weights 500 and 800"),
  })
  .superRefine(({ fonts, files }, context) => {
    for (const family of new Set([fonts.display, fonts.code])) {
      if (!files.some((file) => file.family === family)) context.addIssue({ code: "custom", path: ["files"], message: `there is no file for the font "${family}"` });
    }
  });
export type Theme = z.infer<typeof Theme>;

/**
 * Validates a theme.
 * @throws with a readable list of problems.
 */
export function parseTheme(text: string): Theme {
  const result = Theme.safeParse(JSON.parse(text));
  if (!result.success) throw new Error(`invalid theme:\n${z.prettifyError(result.error)}`);
  return result.data;
}
