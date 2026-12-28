import { duration, type Beat, type Size, type Storyboard } from "@ekonte/schema/browser";
import { ART, FRAMES, type Frame } from "./frame.js";
import { text } from "./html.js";
import { createRng } from "./rng.js";
import type { Pack, Scene, SceneBuild, SceneContext, Timeline } from "./scene.js";
import { selectScenes } from "./select.js";
import type { Theme } from "./theme.js";

/** What the renderer writes into the page next to the storyboard. */
export interface FilmData {
  board: Storyboard;
  size: Size;
  theme: Theme;
}

/** How long the camera takes to reach the next beat, centered on the cut. */
const MOVE = 0.5;

/** Share of normal speed at which a spotlight scene plays. */
const SLOW = 0.75;

/** Styles every pack can rely on. */
const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-variant-ligatures:none;overflow:hidden;background:var(--paper)}
#root{position:relative;overflow:hidden;background:var(--paper);color:var(--ink);font:600 40px/1.25 var(--font-body)}
#backdrop,#camera{position:absolute;inset:0}
.cell{position:absolute}
.panel{position:absolute;overflow:hidden}
.panel.light{background:var(--light);color:var(--ink)}
.panel.dark{background:var(--dark);color:var(--on-dark)}
.art{position:absolute;width:${ART.w}px;height:${ART.h}px;transform-origin:0 0}
.caption{position:absolute;font:400 72px/1.04 var(--font-display);letter-spacing:-.02em;text-wrap:balance}
.caption.bad{color:var(--bad)}.caption.good{color:var(--good)}
.code{font:500 36px/50px var(--font-code);white-space:pre}
.word{white-space:nowrap}
.bar{display:inline-block;height:.72em;background:currentColor;opacity:.75;border-radius:.08em;max-width:100%}
.fill{position:absolute;inset:0}
`;

/**
 * Runs a pack's code with `Math.random` disabled, and the clock too while it
 * builds markup, so a scene that would differ between renders fails at once
 * instead of flickering.
 */
function pure<T>(scene: string, clock: boolean, work: () => T): T {
  const random = Math.random;
  const now = Date.now;
  const banned = (name: string) => () => {
    throw new Error(`${scene} used ${name}; use the rng and seconds it is given`);
  };
  Math.random = banned("Math.random");
  if (clock) Date.now = banned("Date.now");
  try {
    return work();
  } finally {
    Math.random = random;
    Date.now = now;
  }
}

/**
 * Shrinks text until it fits its box. Elements opt in with
 * `data-fit="smallest size in px"`; the starting size is their own.
 */
function fitText(root: HTMLElement): void {
  for (const element of [root, ...root.querySelectorAll<HTMLElement>("[data-fit]")]) {
    if (!element.dataset.fit) continue;
    const smallest = Number(element.dataset.fit);
    let size = parseFloat(getComputedStyle(element).fontSize);
    while (size > smallest && (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1)) {
      size = Math.max(smallest, size - 2);
      element.style.fontSize = `${size}px`;
    }
  }
}

const place = (box: { x: number; y: number; w: number; h: number }) =>
  `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;

/** Mounts one beat and returns a timeline that starts at 0. */
function mount(camera: HTMLElement, beat: Beat, scene: Scene, owner: number, frame: Frame, context: SceneContext, index: number) {
  const built: SceneBuild = pure(scene.id, true, () => scene.build(beat, context));
  const { art, panel } = frame;
  const tone = beat.caption.tone === "plain" ? "" : beat.caption.tone;
  camera.insertAdjacentHTML(
    "beforeend",
    `<section class="cell pack-${owner} ${beat.action}${beat.spotlight ? " spotlight" : ""}" id="beat-${index}" data-scene="${text(scene.id)}"
      style="left:${frame.step.x * index}px;top:${frame.step.y * index}px;width:${frame.width}px;height:${frame.height}px">
      <div class="panel ${built.panel ?? "light"}" style="${place(panel)}">
        <div class="art" style="transform:scale(${art.scale})">${built.html}</div>
      </div>
      <div class="caption ${tone}" data-fit="44" style="${place(frame.caption)}">${text(beat.caption.text)}</div>
    </section>`,
  );
  const cell = camera.lastElementChild as HTMLElement;
  const artElement = cell.querySelector<HTMLElement>(".art") as HTMLElement;
  const panelElement = cell.querySelector<HTMLElement>(".panel") as HTMLElement;
  artElement.style.left = `${art.x - panel.x - panelElement.clientLeft}px`;
  artElement.style.top = `${art.y - panel.y - panelElement.clientTop}px`;
  cell.querySelectorAll<HTMLElement>("[data-fit]").forEach(fitText);
  const tl = gsap.timeline();
  pure(scene.id, false, () =>
    built.timeline(tl, (selector) => [...artElement.querySelectorAll<HTMLElement>(selector)], {
      art: artElement,
      panel: panelElement,
      cell,
    }),
  );
  return { cell, tl };
}

/**
 * Builds the whole film as one paused, seekable timeline.
 *
 * Beats are cells on a large sheet and a camera moves between them. A cell is
 * visible from the beat before it until the camera has left, but its content
 * only appears once the camera is on its way. The film ends on
 * a copy of the opening frame, so it loops without a visible cut.
 *
 * @param packs the chosen pack first and the core pack last.
 */
export function assemble(root: HTMLElement, data: FilmData, packs: Pack[]): Timeline {
  const { board, theme } = data;
  const frame = FRAMES[data.size];
  const total = duration(board);
  const scenes = selectScenes(board, packs);
  let clock = 0;
  const beats = board.beats.map((beat) => {
    const start = clock;
    clock += beat.seconds;
    return { beat, start };
  });

  const style = document.createElement("style");
  style.textContent = [
    BASE_CSS,
    ...[...packs].reverse().map((pack) => pack.css ?? ""),
    ...packs.map((pack, index) => `.pack-${index}{${pack.sceneCss ?? ""}}`),
  ].join("\n");
  const owner = (scene: Scene) => packs.findIndex((pack) => pack.scenes.includes(scene));
  document.head.append(style);
  const world =
    packs.map((pack) => pack.world?.({ theme, frame, rng: createRng(board.seed, 999), duration: total, beats })).find(Boolean) ?? {};
  root.innerHTML = `<div id="backdrop" data-layout-ignore>${world.backdrop ?? ""}</div><div id="camera"></div>`;
  const camera = root.querySelector<HTMLElement>("#camera") as HTMLElement;
  const film = gsap.timeline({ paused: true });

  const contextFor = (beat: Beat, index: number): SceneContext => ({
    theme,
    frame,
    rng: createRng(board.seed, index, 7),
    seconds: beat.spotlight ? beat.seconds * SLOW : beat.seconds,
    spotlight: beat.spotlight === true,
  });
  const move =
    world.move ??
    ((tl: Timeline, target: HTMLElement, index: number, at: number) => {
      tl.to(target, { x: -frame.step.x * index, y: -frame.step.y * index, duration: MOVE, ease: "expo.inOut" }, at - MOVE / 2);
    });

  for (const [index, { beat, start }] of beats.entries()) {
    const { cell, tl } = mount(camera, beat, scenes[index] as Scene, owner(scenes[index] as Scene), frame, contextFor(beat, index), index);
    const speed = Math.max(beat.spotlight ? SLOW : 1, tl.duration() / beat.seconds);
    film.add(tl.timeScale(speed), start);
    const from = beats[index - 1]?.start ?? 0;
    if (index > 0) {
      film.set(cell, { autoAlpha: 0 }, 0);
      film.set(cell, { autoAlpha: 1 }, Math.max(0.01, from));
      const content = [cell.querySelector(".art"), cell.querySelector(".caption")];
      film.set(content, { autoAlpha: 0 }, 0);
      film.set(content, { autoAlpha: 1 }, start - MOVE / 2);
      move(film, camera, index, start);
    }
    film.set(cell, { autoAlpha: 0 }, start + beat.seconds + MOVE / 2);
  }

  world.timeline?.(film, (selector) => [...root.querySelectorAll<HTMLElement>(selector)]);

  // Copied from the finished first cell, world decorations included, so the
  // last frame and the first are the same picture.
  film.time(0.001);
  const loop = (camera.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
  film.time(0);
  loop.id = "loop";
  loop.dataset.layoutIgnore = "";
  loop.style.left = `${frame.step.x * beats.length}px`;
  loop.style.top = `${frame.step.y * beats.length}px`;
  camera.append(loop);
  film.set(loop, { autoAlpha: 0 }, 0);
  film.set(loop, { autoAlpha: 1 }, beats.at(-1)?.start ?? 0);
  move(film, camera, beats.length, total - MOVE / 2);
  return film;
}

/**
 * Entry point of the rendered page. Waits for fonts, since text is measured,
 * then registers the film where the renderer looks for it.
 */
export async function play(packs: Pack[]): Promise<void> {
  gsap.config({ nullTargetWarn: false });
  const data = JSON.parse(document.getElementById("film-data")?.textContent ?? "") as FilmData;
  await Promise.all(data.theme.files.map((font) => document.fonts.load(`${font.weight} 40px "${font.family}"`)));
  const film = assemble(document.getElementById("root") as HTMLElement, data, packs);
  const registry = window as unknown as { __timelines?: Record<string, Timeline> };
  registry.__timelines = { ...registry.__timelines, main: film };
}
