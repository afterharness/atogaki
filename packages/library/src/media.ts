import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { Size } from "@atogaki/schema";
import type { Reel } from "./reel.js";

const exec = promisify(execFile);

/** Longest a single look at a video may take, so a damaged file cannot hang the caller. */
const TIMEOUT = 30_000;

/** Width of posters in pixels: sharp on a card in the library, and still light. */
const POSTER_WIDTH = 960;

/** The ffmpeg to use. The variable is the one the renderer reads too. */
const ffmpeg = () => process.env.HYPERFRAMES_FFMPEG_PATH ?? "ffmpeg";

/** The ffprobe that belongs to that ffmpeg: its neighbor, or the one on the path. */
function ffprobe(): string {
  const chosen = process.env.HYPERFRAMES_FFMPEG_PATH;
  return chosen ? join(dirname(chosen), `ffprobe${extname(chosen) === ".exe" ? ".exe" : ""}`) : "ffprobe";
}

/** What can be learned about a reel from the video alone. */
export interface Probe {
  width: number;
  height: number;
  seconds: number;
  bytes: number;
  /** Null when the shape is not one Atogaki renders. */
  size: Size | null;
  format: Reel["format"];
}

/** The parts of ffprobe's JSON that are used here. */
interface Report {
  streams?: { width?: number; height?: number }[];
  format?: { format_name?: string; duration?: string };
}

/** Names a shape. Scaled-down GIFs count too, so a little rounding is allowed. */
function sizeOf(width: number, height: number): Size | null {
  const near = (ratio: number) => Math.abs(width / height / ratio - 1) < 0.01;
  return near(16 / 9) ? "16:9" : near(1) ? "1:1" : near(9 / 16) ? "9:16" : null;
}

/**
 * Measures a video with ffprobe.
 * @throws when ffprobe is missing, or the file is not a readable MP4 or GIF.
 */
export async function probe(file: string): Promise<Probe> {
  const path = resolve(file);
  const { size: bytes } = await stat(path);
  const args = ["-v", "error", "-select_streams", "V:0", "-show_entries", "stream=width,height:format=format_name,duration", "-of", "json", path];
  const { stdout } = await exec(ffprobe(), args, { timeout: TIMEOUT }).catch((error: NodeJS.ErrnoException) => {
    throw new Error(error.code === "ENOENT" ? "ffprobe was not found; install ffmpeg first" : `${path} is not a readable video`);
  });
  const { streams, format } = JSON.parse(stdout) as Report;
  const { width, height } = streams?.[0] ?? {};
  const names = format?.format_name?.split(",") ?? [];
  const kind = names.includes("gif") ? "gif" : names.includes("mp4") ? "mp4" : null;
  if (!width || !height || !kind) throw new Error(`${path} is not an MP4 or GIF video`);
  return { width, height, seconds: Number(format?.duration) || 0, bytes, size: sizeOf(width, height), format: kind };
}

/**
 * Saves one frame of a video as a JPEG.
 * @returns whether there is a picture at `output` now.
 */
export async function saveFrame(file: string, second: number, output: string): Promise<boolean> {
  const picture = ["-frames:v", "1", "-vf", `scale=${POSTER_WIDTH}:-2`, "-c:v", "mjpeg", "-q:v", "3", "-f", "image2", "-update", "1"];
  const args = ["-nostdin", "-v", "error", "-y", "-ss", second.toFixed(3), "-i", file, ...picture, output];
  return exec(ffmpeg(), args, { timeout: TIMEOUT }).then(() => isFile(output), () => false);
}

/** Whether there is a file at a path. */
export const isFile = (path: string): Promise<boolean> => stat(path).then((found) => found.isFile(), () => false);
