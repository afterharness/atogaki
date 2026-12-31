import { Cut, Size, Tier } from "@atogaki/schema";
import { z } from "zod";

/** One step of the storyboard a reel was rendered from, as a line in a list. */
export const Beat = z.object({
  start: z.number().min(0).describe("Second of the video at which it plays"),
  seconds: z.number().positive(),
  action: z.string(),
  agent: z.string().describe('"main", or a subagent\'s id'),
  text: z.string().describe("What the step does, in the words of the transcript"),
  spotlight: z.boolean().optional(),
});
export type Beat = z.infer<typeof Beat>;

/** A copy of a reel that was uploaded to a platform. */
export const Publication = z.object({
  platform: z.string(),
  url: z.url(),
  privacy: z.enum(["private", "unlisted", "public"]).describe("As it was right after the upload"),
  at: z.iso.datetime(),
});
export type Publication = z.infer<typeof Publication>;

/**
 * A rendered video in the library.
 *
 * What a list of reels shows of the storyboard is copied in when the reel is
 * rendered, and `storyboard` names the saved version that has all of it.
 * Videos that were imported have no storyboard, so those parts are null or empty.
 */
export const Reel = z.object({
  id: z.string().regex(/^[a-z0-9]{12}$/),
  title: z.string().min(1).max(200),
  file: z.string().describe("Absolute path of the video"),
  format: z.enum(["mp4", "gif"]),
  size: Size.nullable().describe("Null when the shape is not one Atogaki renders"),
  width: z.number(),
  height: z.number(),
  seconds: z.number(),
  bytes: z.number(),
  created: z.iso.datetime(),
  pack: z.string().nullable(),
  with: z.array(z.string()),
  theme: z.string().nullable().describe("Null for the pack's own colors"),
  cut: Cut.nullable(),
  tier: Tier.nullable(),
  mode: z.enum(["public", "abstract"]).nullable(),
  harness: z.string().nullable(),
  models: z.array(z.string()).optional().describe("Missing for reels from before models were credited"),
  commit: z.string().nullable(),
  work: z.string().nullable().describe("Fingerprint of the session and the text on screen. Reels that share it show the same work in different looks"),
  beats: z.array(Beat),
  favorite: z.boolean(),
  tags: z.array(z.string().min(1).max(40)).max(20),
  storyboard: z
    .object({ project: z.string(), version: z.number().int().positive() })
    .optional()
    .describe("The saved version that it was rendered from. Missing for reels from before versions were kept"),
  packs: z
    .array(z.object({ name: z.string(), version: z.string() }))
    .optional()
    .describe("The versions of the packs it was drawn with, as far as those have one"),
  published: z.array(Publication).optional().describe("Uploads of exactly this video. A new render starts without any"),
});
export type Reel = z.infer<typeof Reel>;

/** What a person may change about a reel after it exists. */
export const ReelPatch = Reel.pick({ title: true, pack: true, favorite: true, tags: true }).partial().strict();
export type ReelPatch = z.infer<typeof ReelPatch>;

/**
 * A reel as the web app sees it. The path stays on the server's side except
 * for its last part, and so does the storyboard, which is named after a session.
 */
export type ReelView = Omit<Reel, "file" | "storyboard"> & {
  /** Name of the file, without its folder. */
  name: string;
  /** The video was moved or deleted outside of Atogaki. */
  missing: boolean;
  /** The storyboard it was rendered from was kept. */
  versioned: boolean;
};
