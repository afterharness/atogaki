import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { duration, leadOf, openedStep, type Size, type Sounds, type Storyboard } from "@atogaki/schema";
import { FRAMES, type Casting, type FilmData } from "@atogaki/stage";
import { build } from "esbuild";
import { fence } from "./fence.js";
import { hits, openingHits, type Hit } from "./cues.js";
import { castOf, checkPatterns, filePath, openingOf, openingProblems, packageDir, pinProblems, resolvePack, resolveTheme, type PackRef } from "./pack.js";
import { loadRecordings } from "./recordings.js";
import { mix, over, wav, type Stereo } from "./synth.js";

export interface ComposeOptions {
  size: Size;
  /** Folder to write; its previous contents are replaced. */
  dir: string;
  /** Overrides the storyboard's pack. */
  pack?: string;
  /** Report text on screen that is hard to read. */
  strict?: boolean;
  /** Play certain animations instead of choosing some. */
  cast?: Casting;
  /** Play these cold opens after each other, instead of the one that the storyboard has. */
  openings?: FilmData["openings"];
  theme?: string;
  fps?: number;
  cwd?: string;
  /** Leave out the pack's sounds. */
  mute?: boolean;
  /** Overwrite files in place, so a preview that is watching them survives. */
  inPlace?: boolean;
  /** Told about parts of the storyboard that are passed over. */
  onNote?: (text: string) => void;
}

/**
 * The page may load its own files and nothing else, so pack code cannot send a
 * storyboard anywhere with a request.
 */
const POLICY = "default-src 'self' 'unsafe-inline' data: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/**
 * Closes the ways out that a policy does not cover: going to another address,
 * opening one, and WebRTC. It runs before any pack.
 *
 * Code that sets out to get around this can, which is why a render also runs
 * in a browser without a network, see `confine`. A preview opens in the
 * person's own browser, and there this is all there is.
 */
const GUARD = `window.navigation?.addEventListener("navigate",(e)=>{if(new URL(e.destination.url).origin!==location.origin)e.preventDefault()});
window.open=()=>null;
for(const name of ["RTCPeerConnection","webkitRTCPeerConnection","WebTransport"])delete window[name];`;

/** The sounds of a film, with those of its cold open, which can be from another pack. */
async function soundtrack(board: Storyboard, voiced: PackRef, opening: ReturnType<typeof openingOf>): Promise<Stereo | undefined> {
  const seconds = duration(board);
  const play = async (ref: PackRef, find: (sounds: Sounds) => Hit[], isAlone: boolean) => {
    if (!ref.sounds) return undefined;
    const { bed, ...voices } = ref.sounds;
    return mix(find(ref.sounds), isAlone ? voices : ref.sounds, seconds, await loadRecordings(ref.sounds, ref));
  };
  const first = (sounds: Sounds) => (opening ? openingHits(board, sounds, opening.id.slice(opening.pack.id.length + 1)) : []);
  const isOwn = opening?.pack.dir === voiced.dir;
  const film = await play(voiced, (sounds) => [...hits(board, sounds), ...(isOwn ? first(sounds) : [])], false);
  const guest = opening && !isOwn ? await play(opening.pack, first, true) : undefined;
  return film && guest ? over(film, guest) : film;
}

/**
 * Writes a self-contained HyperFrames project for a storyboard: one page, the
 * bundled packs, GSAP, fonts, and the soundtrack. Nothing in it points at the network.
 */
export async function compose(board: Storyboard, options: ComposeOptions): Promise<string> {
  const { dir, size } = options;
  const pack = await resolvePack(options.pack ?? board.pack, options.cwd);
  const joining = await Promise.all((board.with ?? []).map((name) => resolvePack(name, options.cwd)));
  const core = await resolvePack("core");
  const { theme, dir: themeDir } = await resolveTheme(options.theme ?? board.theme, [pack, ...joining], options.cwd);
  const frame = FRAMES[size];
  const assets = join(dir, "assets");
  if (!options.inPlace) await rm(dir, { recursive: true, force: true });
  await mkdir(assets, { recursive: true });

  const fonts = await Promise.all(
    theme.files.map(async (font, index) => {
      const source = filePath(font.file, themeDir);
      // Numbered, because fonts in different folders can have the same name.
      const target = `font-${index}${extname(source)}`;
      await cp(source, join(assets, target));
      return `@font-face{font-family:"${font.family}";font-weight:${font.weight};src:url("assets/${target}")}`;
    }),
  );
  await cp(join(packageDir("gsap"), "dist", "gsap.min.js"), join(assets, "gsap.min.js"));

  const cast = castOf(pack, joining, core);
  const { packs, coreJoins } = cast;
  checkPatterns(board.animations ?? [], packs);
  for (const problem of [...pinProblems(board, packs), ...openingProblems(board, cast)]) options.onNote?.(problem);
  const opening = openingOf(board, cast);
  const openings = options.openings ?? (opening ? [{ id: opening.id, step: openedStep(board).id, seconds: leadOf(board) }] : []);
  const imports = packs.map((item, index) => `import pack${index} from ${JSON.stringify(item.entry)};`);
  await build({
    stdin: {
      contents: `import { play } from "@atogaki/stage";\n${imports.join("\n")}\nplay([${packs.map((_, index) => `pack${index}`)}], ${coreJoins});`,
      resolveDir: import.meta.dirname,
    },
    bundle: true,
    // Packs share this copy, so one in any folder works without installing it.
    alias: { "@atogaki/stage": join(packageDir("@atogaki/stage"), "dist", "index.js") },
    format: "iife",
    platform: "browser",
    target: "chrome120",
    outfile: join(assets, "film.js"),
    plugins: [fence(packs.map((item) => item.dir))],
    logLevel: "silent",
  });

  const data: FilmData = {
    board: { ...board, steps: board.steps.map(({ from: _from, ...step }) => step) as Storyboard["steps"] },
    size,
    theme,
    ...(options.cast ? { cast: options.cast } : {}),
    ...(options.strict ? { strict: Object.fromEntries(packs.map((item) => [item.id, { ...item.animations, open: Object.keys(item.openings) }])) } : {}),
    ...(openings.length > 0 ? { openings } : {}),
  };
  const seconds = duration(board) + (options.openings ?? []).reduce((sum, item) => sum + item.seconds, 0);
  const sound = options.mute ? undefined : await soundtrack(board, pack.sounds ? pack : core, opening);
  if (sound) await writeFile(join(assets, "sound.wav"), wav(sound));
  const audio = sound ? `<audio id="sound" src="assets/sound.wav" data-start="0" data-duration="${seconds}" data-volume="1"></audio>` : "";
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  await writeFile(
    join(dir, "index.html"),
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<script>${GUARD}</script>
<title>Atogaki reel</title>
<style>${fonts.join("\n")}
*{margin:0;padding:0}
body{overflow:hidden;background:${theme.start.sky}}
#root{position:relative;overflow:hidden;width:${frame.width}px;height:${frame.height}px}
#scene{display:block}</style>
</head>
<body style="width:${frame.width}px;height:${frame.height}px">
<div id="root" data-composition-id="main" data-start="0" data-duration="${seconds}" data-width="${frame.width}" data-height="${frame.height}" data-fps="${options.fps ?? 30}"><canvas id="scene" width="${frame.width}" height="${frame.height}"></canvas>${audio}</div>
<script src="assets/gsap.min.js"></script>
<script>window.__timelines = window.__timelines || {};</script>
<script type="application/json" id="film-data">${json}</script>
<script src="assets/film.js"></script>
</body>
</html>
`,
  );
  return dir;
}
