import { z } from "zod";
import { Header, SessionEvent } from "./event.js";
import { PackIndex, PackManifest } from "./pack.js";
import { Sounds } from "./sounds.js";
import { Storyboard } from "./storyboard.js";
import { Theme } from "./theme.js";

/**
 * The published JSON Schemas, keyed by file name. The copies in
 * `packages/schema/json` are generated from these and a test keeps them equal.
 */
export function jsonSchemas(): Record<string, unknown> {
  return {
    "header.schema.json": z.toJSONSchema(Header),
    "event.schema.json": z.toJSONSchema(SessionEvent),
    "storyboard.schema.json": z.toJSONSchema(Storyboard),
    "theme.schema.json": z.toJSONSchema(Theme),
    // What a pack author writes, so values with a default may be left out.
    "sounds.schema.json": z.toJSONSchema(Sounds, { io: "input" }),
    "pack.schema.json": z.toJSONSchema(PackManifest, { io: "input" }),
    "pack-index.schema.json": z.toJSONSchema(PackIndex, { io: "input" }),
  };
}
