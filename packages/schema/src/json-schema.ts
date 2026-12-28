import { z } from "zod";
import { Header, SessionEvent } from "./event.js";
import { Storyboard } from "./storyboard.js";

/**
 * The published JSON Schemas, keyed by file name. The copies in
 * `packages/schema/json` are generated from these and a test keeps them equal.
 */
export function jsonSchemas(): Record<string, unknown> {
  return {
    "header.schema.json": z.toJSONSchema(Header),
    "event.schema.json": z.toJSONSchema(SessionEvent),
    "storyboard.schema.json": z.toJSONSchema(Storyboard),
  };
}
