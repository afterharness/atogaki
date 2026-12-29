import { z } from "zod";
import { ACTIONS, type Action } from "./storyboard.js";

/**
 * The `atogaki` part of a pack's `package.json`. Every part is optional, but a
 * pack has to bring something: what it leaves out comes from the core pack.
 */
export const PackManifest = z
  .strictObject({
    entry: z.string().optional().describe("The module with the world and the animations"),
    theme: z.string().optional().describe("The JSON file with the colors and fonts"),
    sounds: z.string().optional().describe("The JSON file with the sounds"),
    animations: z.partialRecord(z.enum(ACTIONS as [Action, ...Action[]]), z.array(z.string())).default({}).describe("Names of the animations by action, without the name of the pack"),
  })
  .superRefine(({ entry, theme, sounds, animations }, context) => {
    if (!entry && !theme && !sounds) context.addIssue({ code: "custom", message: "a pack needs an entry, a theme, or sounds" });
    if (!entry && Object.keys(animations).length > 0) context.addIssue({ code: "custom", path: ["animations"], message: "there is no entry that could hold these animations" });
  });
export type PackManifest = z.infer<typeof PackManifest>;

/**
 * Validates the `atogaki` part of a manifest.
 * @throws with a readable list of problems.
 */
export function parsePackManifest(value: unknown): PackManifest {
  const result = PackManifest.safeParse(value);
  if (!result.success) throw new Error(`invalid "atogaki" in package.json:\n${z.prettifyError(result.error)}`);
  return result.data;
}
