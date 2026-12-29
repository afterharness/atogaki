import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Sounds } from "@atogaki/schema";
import { filePath, type PackRef } from "./pack.js";
import { RATE, type Recordings } from "./synth.js";

/**
 * Decodes every recording that a pack's voices are cut from, with the same
 * ffmpeg that the renderer uses.
 * @throws when a file is missing or is not audio.
 */
export async function loadRecordings(sounds: Sounds, pack: PackRef): Promise<Recordings> {
  const files = [...new Set(Object.values(sounds.voices).flatMap((voice) => voice.takes.map((take) => take.file)))];
  const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH ?? "ffmpeg";
  return new Map(
    await Promise.all(
      files.map(async (file) => {
        const args = ["-v", "error", "-i", filePath(file, pack.dir), "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"];
        const { stdout } = await promisify(execFile)(ffmpeg, args, { encoding: "buffer", maxBuffer: 1 << 28 });
        // Copied, because samples have to be aligned in memory.
        return [file, new Float32Array(new Uint8Array(stdout).buffer)] as const;
      }),
    ),
  );
}
