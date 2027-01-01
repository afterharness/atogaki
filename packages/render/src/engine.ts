import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { schedule, type Slot, type Storyboard } from "@atogaki/schema";
import { packageDir } from "./pack.js";

/**
 * The only module that knows about HyperFrames. It is a young project that
 * releases often, so its version is pinned exactly and everything Atogaki
 * needs from it goes through the functions here.
 */
interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** Loads `confine` into the renderer, and into any other Node process that it starts. */
const CONFINED = `--import=${new URL(`./confine${extname(import.meta.filename)}`, import.meta.url)}`;

/** How long a program gets to end by itself, in milliseconds, once it was told to. */
const GRACE = 5000;

/** What to do with the lines that a program prints, and what stops it early. */
interface Watch {
  onLine?: ((line: string) => void) | undefined;
  signal?: AbortSignal | undefined;
}

/** @throws the reason of the signal, when that stopped the program. */
function run(command: string, args: string[], cwd: string, { onLine, signal }: Watch = {}): Promise<Run> {
  return new Promise((done, fail) => {
    if (signal?.aborted) return fail(signal.reason);
    const child = spawn(command, args, {
      cwd,
      env: {
        ...process.env,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, CONFINED].filter(Boolean).join(" "),
        HYPERFRAMES_NO_TELEMETRY: "1", HYPERFRAMES_NO_WARM_CHECK: "1", DO_NOT_TRACK: "1", NO_COLOR: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk;
      if (onLine) String(chunk).split("\n").forEach(onLine);
    });
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
    // The renderer closes its browsers when it is asked to end, which it cannot do when it is killed.
    let last: NodeJS.Timeout | undefined;
    const stop = () => {
      child.kill("SIGTERM");
      last = setTimeout(() => child.kill("SIGKILL"), GRACE);
    };
    signal?.addEventListener("abort", stop, { once: true });
    const finish = () => {
      clearTimeout(last);
      signal?.removeEventListener("abort", stop);
    };
    child.on("error", (error) => {
      finish();
      fail(error);
    });
    child.on("close", (code) => {
      finish();
      if (signal?.aborted) fail(signal.reason);
      else done({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function hyperframes(args: string[], cwd: string, watch?: Watch): Promise<Run> {
  const dir = packageDir("hyperframes");
  const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  return run(process.execPath, [join(dir, manifest.bin.hyperframes), ...args], cwd, watch);
}

export interface RenderOptions {
  output: string;
  format?: "mp4" | "gif";
  fps?: number;
  quality?: "draft" | "looks" | "delivery";
  /** Render in Docker, for byte-identical files across machines. */
  docker?: boolean;
  workers?: number;
  /** Receives overall progress from 0 to 100. */
  onProgress?: (percent: number) => void;
  /** Stops the render. What it wrote until then is deleted. */
  signal?: AbortSignal | undefined;
}

/** Width of GIFs, which is smaller for upright ones, as they are that much higher. Full-size GIFs are too heavy for a pull request. */
const GIF_WIDTH = "'if(lt(iw,ih),540,800)'";

/**
 * Renders a composition folder to a video file.
 *
 * GIFs are rendered as video first and then converted with a palette built
 * from the film itself, which keeps flat colors clean at a small size.
 *
 * @throws with the renderer's last output when rendering fails, and when the
 * code of a pack did. The renderer itself would carry on with the last frame
 * that worked, so what it wrote then is deleted. When `options.signal` stops it,
 * the reason of that is thrown.
 */
export async function render(dir: string, options: RenderOptions): Promise<string> {
  const output = resolve(options.output);
  const gif = options.format === "gif";
  const target = gif ? join(dir, "film.mp4") : output;
  await mkdir(dirname(output), { recursive: true });
  const args = ["render", "-o", target, "--fps", String(options.fps ?? (gif ? 15 : 30)), "--quality", options.quality ?? "looks"];
  // The scene is always in motion, which the renderer's own setting spends far too much on.
  if (options.quality === undefined && !gif) args.push("--crf", "22");
  if (options.docker) args.push("--docker");
  if (options.workers) args.push("--workers", String(options.workers));
  const { signal } = options;
  const discard = async (error: unknown): Promise<never> => {
    if (signal?.aborted) await rm(output, { force: true });
    throw error;
  };
  const onLine = (line: string) => {
    const progress = /^@hf-progress (\{.*\})/.exec(line.trim());
    if (progress) options.onProgress?.(JSON.parse(progress[1] as string).pct);
  };
  const result = await hyperframes(args, dir, { onLine, signal }).catch(discard);
  if (result.code !== 0) throw new Error(`render failed:\n${tail(result)}`);
  const broken = [...new Set(Array.from(result.stderr.matchAll(/atogaki: (.+ failed: .*)/g), (match) => match[1]))];
  if (broken.length > 0) {
    await rm(target, { force: true });
    throw new Error(`nothing was rendered, because a pack has an error in it:\n${broken.join("\n")}`);
  }
  if (gif) {
    const filter = `scale=${GIF_WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;
    const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH ?? "ffmpeg";
    const converted = await run(ffmpeg, ["-v", "error", "-y", "-i", target, "-vf", filter, "-loop", "0", output], dir, { signal }).catch(discard);
    if (converted.code !== 0) throw new Error(`gif conversion failed:\n${tail(converted)}`);
    await rm(target);
  }
  return output;
}

/** The moment of a step when its animation has the most to show, in seconds. */
export const highlight = ({ start, end }: Slot): number => Number((start + (end - start) * 0.65).toFixed(3));

/** That moment of every step, and of the cold open. Steps that play side by side can share one. */
export const highlights = (board: Storyboard): number[] => [...new Set([...(board.open ? [{ start: 0, end: board.open.seconds }] : []), ...schedule(board)].map(highlight))];

/** One problem found while auditing a rendered page. */
export interface Finding {
  kind: "runtime" | "layout" | "contrast" | "lint" | "craft";
  code: string;
  severity: "error" | "warning";
  message: string;
  time?: number;
  selector?: string;
  text?: string;
}

/**
 * Audits a composition in a real browser: script errors, failed requests,
 * text outside its box or the safe area, and unreadable contrast.
 *
 * @param options.at moments to look at, in seconds. See `highlights`.
 * @throws when the audit itself could not run.
 */
export async function audit(dir: string, options: { at?: number[] } = {}): Promise<Finding[]> {
  const result = await hyperframes(["check", "--json", "--no-cache", ...(options.at ? ["--at", options.at.join(",")] : [])], dir);
  let report: Record<string, any>;
  try {
    report = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
  } catch {
    throw new Error(`audit failed:\n${tail(result)}`);
  }
  if (report.browserSkipped) throw new Error(`audit could not open the page:\n${tail(result)}`);
  return (["runtime", "layout", "contrast", "lint", "craft"] as const).flatMap((kind) =>
    (report[kind]?.findings ?? [])
      .filter((finding: Finding) => finding.severity !== ("info" as string) && !EXPECTED.has(finding.code))
      .map((finding: Finding & { text?: string }) => ({
        kind,
        code: finding.code,
        severity: finding.severity,
        message: finding.message,
        ...(finding.time === undefined ? {} : { time: finding.time }),
        ...(finding.selector ? { selector: finding.selector } : {}),
        ...(finding.text ? { text: finding.text } : {}),
      })),
  );
}

/**
 * Saves still frames at the given seconds and returns the folder they are in.
 * Uses software rendering, so equal pages give equal files.
 * @param signal stops it, and is then thrown.
 */
export async function snapshot(dir: string, at: number[], signal?: AbortSignal): Promise<string> {
  const output = join(dir, "frames");
  const result = await hyperframes(["snapshot", "--at", at.join(","), "--no-end", "--no-browser-gpu", "-o", output], dir, { signal });
  if (result.code !== 0) throw new Error(`could not capture frames:\n${tail(result)}`);
  return output;
}

/** Takes pictures and returns them by the second they show. */
export async function pictures(dir: string, at: number[], signal?: AbortSignal): Promise<{ folder: string; files: Map<number, string> }> {
  const folder = await snapshot(dir, at, signal);
  const files = (await readdir(folder)).flatMap((name) => {
    const second = /^frame-\d+-at-([\d.]+)s\.png$/.exec(name)?.[1];
    return second ? [[Number(second), join(folder, name)] as const] : [];
  });
  return { folder, files: new Map(files) };
}

/** Puts pictures of equal size on one sheet, row by row, `width` pixels wide each. */
export async function sheet(files: string[], output: string, { columns, width }: { columns: number; width: number }): Promise<void> {
  const dir = await mkdtemp(join(dirname(files[0] as string), "sheet-"));
  await Promise.all(files.map((file, index) => cp(file, join(dir, `${index}.png`))));
  const filter = `scale=${width}:-1:flags=lanczos,tile=${columns}x${Math.ceil(files.length / columns)}:padding=8`;
  const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH ?? "ffmpeg";
  const made = await run(ffmpeg, ["-v", "error", "-y", "-i", join(dir, "%d.png"), "-vf", filter, "-frames:v", "1", "-q:v", "3", output], dir);
  if (made.code !== 0) throw new Error(`could not put pictures on a sheet:\n${tail(made)}`);
}

/**
 * Opens the renderer's own live preview, which reloads when the composition
 * changes, and keeps it in the foreground until it exits.
 */
export function preview(dir: string, options: { port?: number } = {}): Promise<number> {
  return new Promise((done, fail) => {
    const bin = join(packageDir("hyperframes"), "bin", "hyperframes.mjs");
    const args = [bin, "preview", "--foreground", ...(options.port ? ["--port", String(options.port)] : [])];
    const child = spawn(process.execPath, args, {
      cwd: dir,
      env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1" },
      stdio: "inherit",
    });
    child.on("error", fail);
    child.on("close", (code) => done(code ?? 0));
  });
}

/** Findings that do not apply here: packs may be silent, and the scene fills the whole frame. */
const EXPECTED = new Set(["film_silent", "canvas_content_at_edge"]);

const tail = (result: Run) => (result.stderr + result.stdout).trim().split("\n").filter((line) => !line.startsWith("@hf-progress")).slice(-15).join("\n");
