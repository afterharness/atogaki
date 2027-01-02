import { z } from "zod";
import { ACTIONS, type Action } from "./storyboard.js";

/**
 * The version of the pack API that this Atogaki has: what packs can use of
 * `@atogaki/stage`, and the formats of their files. It goes up when something
 * is added that packs cannot do without, so that an older Atogaki asks for an
 * update instead of failing on them.
 *
 * Version 2 added abstract mode: `abstract` in animations, `glyph`, and
 * `typeOnly`. Version 3 added upright frames: `frame.safe`, `safeArea`,
 * `safeBottom`, and `codeLane`. Version 4 added cold opens: `openings` in the
 * manifest, in packs, and in sounds, `defineOpening`, `fitText`,
 * `headline`, and `vignette`. Version 5 added `phaseShares`.
 */
export const PACK_API = 5;

/** The oldest version that still works here. It goes up only when packs made for it no longer do. */
export const OLDEST_PACK_API = 1;

/**
 * Names that a published pack can have. They become folders, and are typed on
 * the command line, so they are kept plain.
 */
export const PackName = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be lowercase letters and digits, with single hyphens in between")
  .max(40)
  .refine((name) => !["core", "dawn", "night"].includes(name), "is a name that Atogaki uses itself");

/**
 * The `atogaki` part of a pack's `package.json`. Every part is optional, but a
 * pack has to bring something: what it leaves out comes from the core pack.
 */
export const PackManifest = z
  .strictObject({
    api: z.number().int().positive().default(PACK_API).describe("The version of the pack API that it was made for"),
    entry: z.string().optional().describe("The module with the world and the animations"),
    theme: z.string().optional().describe("The JSON file with the colors and fonts"),
    sounds: z.string().optional().describe("The JSON file with the sounds"),
    animations: z.partialRecord(z.enum(ACTIONS as [Action, ...Action[]]), z.array(z.string())).default({}).describe("Names of the animations by action, without the name of the pack"),
    openings: z.record(z.string().regex(/^[\w.-]+$/), z.string().min(1).max(100)).default({}).describe("Names of the cold opens, each with a few words on what it looks like"),
  })
  .superRefine(({ entry, theme, sounds, animations, openings }, context) => {
    if (!entry && !theme && !sounds) context.addIssue({ code: "custom", message: "a pack needs an entry, a theme, or sounds" });
    if (!entry && Object.keys(animations).length > 0) context.addIssue({ code: "custom", path: ["animations"], message: "there is no entry that could hold these animations" });
    if (!entry && Object.keys(openings).length > 0) context.addIssue({ code: "custom", path: ["openings"], message: "there is no entry that could hold these openings" });
  });
export type PackManifest = z.infer<typeof PackManifest>;

/** Whether packs made for this version of the pack API work here, and if not, what a person can do about it. */
export function apiProblem(api: number): string | null {
  if (api >= OLDEST_PACK_API && api <= PACK_API) return null;
  return api > PACK_API
    ? `it was made for a newer Atogaki (pack API ${api}, and this one has ${PACK_API}); update Atogaki with: atogaki update`
    : `it was made for an older Atogaki (pack API ${api}, and this one needs ${OLDEST_PACK_API} or newer); look for a newer version of the pack`;
}

/**
 * Validates the `atogaki` part of a manifest.
 * @throws with a readable list of problems. The version of the API comes
 * first, since the rest may only look wrong because of it.
 */
export function parsePackManifest(value: unknown): PackManifest {
  const { api } = (value ?? {}) as { api?: unknown };
  const problem = typeof api === "number" ? apiProblem(api) : null;
  if (problem) throw new Error(problem);
  const result = PackManifest.safeParse(value);
  if (!result.success) throw new Error(`invalid "atogaki" in package.json:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/** What a person can find out about a published pack before they install it. */
export const PackRelease = z.object({
  name: PackName,
  version: z.string().regex(/^\d+\.\d+\.\d+$/, "must be a version such as 1.0.0"),
  api: z.number().int().positive(),
  description: z.string().min(1).max(200),
  author: z.string().min(1).max(100),
  license: z.string().min(1).max(100),
  theme: z.boolean().describe("It has colors and fonts of its own"),
  sounds: z.boolean().describe("It has sounds of its own"),
  animations: z.record(z.string(), z.array(z.string())).describe("Names of its animations by action"),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).describe("Checksum of the archive"),
  bytes: z.number().int().positive().describe("Size of the archive"),
});
export type PackRelease = z.infer<typeof PackRelease>;

/**
 * The published list of packs. Entries may have more in them than this
 * version knows, so that the list can grow without breaking older programs.
 */
export const PackIndex = z.object({
  v: z.literal(1),
  packs: z.array(
    PackRelease.extend({
      archive: z.url().describe("Address of the archive"),
      source: z.url().describe("Where to read its code"),
      poster: z.url().optional().describe("A picture of it"),
      preview: z.url().optional().describe("A short video of it"),
    }),
  ),
});
export type PackIndex = z.infer<typeof PackIndex>;
export type PackListing = PackIndex["packs"][number];
