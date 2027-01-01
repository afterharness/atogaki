/// <reference types="gsap" preserve="true" />
import { seedsOf, type Step } from "@atogaki/schema/browser";
import { credit } from "./credit.js";
import { crewStrip } from "./crew.js";
import { castSteps } from "./cast.js";
import { Film, type FilmData } from "./film.js";
import { inspect, report, reportFailure } from "./inspect.js";
import { clamp, part } from "./math.js";
import { hold, momentAt, openingShot } from "./opening.js";
import { createRng } from "./rng.js";
import { safeBottom, type AgentState, type Animation, type Brush, type FileState, type Lens, type Opening, type Pack, type Point, type Scene, type Shot, type World } from "./scene.js";
import { selectAnimations } from "./select.js";

/** Seconds an animation may linger after its step, over the start of the next. */
const TAIL = 0.35;

/** Seconds by which the time that the renderer asks for can be off. */
const SLACK = 0.0005;

/**
 * Runs a pack's code with `Math.random` and the clock disabled, so an
 * animation that would differ between renders fails at once instead of
 * flickering. Errors are reported under the name of what they come from.
 */
function pure<T>(name: string, work: () => T): T {
  const random = Math.random;
  const now = Date.now;
  const banned = (what: string) => () => {
    throw new Error(`it used ${what}; use the rng and progress it is given`);
  };
  Math.random = banned("Math.random");
  Date.now = banned("Date.now");
  try {
    return work();
  } catch (error) {
    reportFailure(name, error);
    throw error;
  } finally {
    Math.random = random;
    Date.now = now;
  }
}

/** The first world among the packs. The core pack always has one. */
function worldOf(packs: Pack[]): { world: World; id: string } {
  const pack = packs.find((item) => item.world);
  if (!pack?.world) throw new Error("no pack has a world");
  return { world: pack.world, id: pack.id };
}

/** Reports a pack or an animation that goes by another name than the manifest says, or that is only in one of the two. */
function compareLists(packs: Pack[], listed: NonNullable<FilmData["strict"]>): void {
  for (const [at, pack] of packs.entries()) {
    const name = Object.keys(listed)[at] as string;
    if (pack.id !== name) {
      report(`the id of the pack is "${pack.id}", but its package.json is named "${name}"; they have to be the same`);
      continue;
    }
    const real = [...pack.animations.map((item) => `${item.handles} ${item.id}`), ...(pack.openings ?? []).map((item) => `open ${item.id}`)];
    const said = Object.entries(listed[name] ?? {}).flatMap(([action, names]) => names.map((name) => `${action} ${pack.id}/${name}`));
    for (const item of real) if (!said.includes(item)) report(`"${item}" is missing from ${item.startsWith("open ") ? "atogaki.openings" : "atogaki.animations"} in the package.json of ${pack.id}`);
    for (const item of said) if (!real.includes(item)) report(`package.json of ${pack.id} lists "${item}", which does not exist`);
  }
}

/**
 * Prepares a film and returns the function that draws any moment of it.
 *
 * @param packs the main pack first, then the ones that join in, and the core
 * pack last.
 * @param coreJoins whether the core pack is one of the packs asked for.
 */
export function prepare(g: Brush, data: FilmData, packs: Pack[], coreJoins = false): (t: number) => void {
  inspect(data.strict !== undefined, g);
  if (data.strict) compareLists(packs, data.strict);
  const { world, id } = worldOf(coreJoins ? [packs.at(-1) as Pack] : packs);
  const { board, chosen } = data.cast
    ? castSteps(data.board, packs.flatMap((pack) => pack.animations), data.cast)
    : { board: data.board, chosen: selectAnimations(data.board, packs, coreJoins) };
  const film = pure(id, () => new Film({ ...data, board }, world, id));

  const seeds = seedsOf(board.steps);

  const shotsAt = (t: number, scene: Scene): { animation: Animation; shot: Shot }[] =>
    board.steps.flatMap((step: Step, index) => {
      const animation = chosen[index];
      const { start, end } = film.slots[index] as { start: number; end: number };
      const last = index === board.steps.length - 1;
      if (!animation || t < start || t >= end + (last ? 1 : TAIL)) return [];
      const visits = film.visits(index).map((visit) => ({
        file: scene.file(visit.track.info.path) as FileState,
        p: (t - visit.start) / (visit.end - visit.start),
      }));
      const agent = scene.agents.find((item) => item.id === step.agent) ?? (scene.agents[0] as AgentState);
      const own = film.boardFor(index, scene);
      // Differs from the film only in pack tests, which play every animation in one.
      const abstract = animation.abstract ?? scene.abstract;
      const shot = {
        p: clamp((t - start) / (end - start)),
        out: last ? 0 : clamp((t - end) / TAIL),
        age: t - start,
        seconds: end - start,
        step, data: step.data, agent, visits, scene: own || abstract !== scene.abstract ? { ...scene, abstract, ...(own ? { board: own } : {}) } : scene, frame: scene.frame, theme: scene.theme,
        rng: createRng(board.seed, seeds[index] as number, 7),
      } as Shot;
      return [{ animation, shot }];
    });

  /**
   * The credit goes with the opening prompt, which includes the first frame
   * and so the cover, and comes back over the numbers at the end. There it is
   * as far from the edge of the safe part in every shape, so that the numbers
   * always fit below.
   */
  const credits = (scene: Scene): void => {
    const { steps } = board;
    const [opening, ending] = [film.slots[0], film.slots.at(-1)];
    const { frame } = scene;
    if (opening && steps[0]?.action === "prompt" && scene.t < opening.end + TAIL) credit(g, scene, board.source, safeBottom(frame, 60), 1 - part(scene.t, opening.end, opening.end + TAIL));
    else if (ending && steps.at(-1)?.action === "end" && scene.t > ending.start) {
      credit(g, scene, board.source, safeBottom(frame, 0) - 140, part((scene.t - ending.start) / (ending.end - ending.start), 0.3, 0.42));
    }
  };

  /**
   * Draws the film at one moment. What a cold open does to it comes on top:
   * its shaking and its darkness, a lens over the whole picture, and whether
   * the animations of the film stay away.
   */
  const drawFilm = (t: number, over?: { shake: number; dark: number; lens: Lens & { at: Point }; alone: boolean }): void => {
    const calm = film.at(t);
    const { width, height } = calm.frame;
    const playing = (scene: Scene) => (over?.alone ? [] : shotsAt(t, scene));
    let shake = over?.shake ?? 0;
    let dark = over?.dark ?? 0;
    for (const { animation, shot } of playing(calm)) {
      const effect = pure(animation.id, () => animation.affect?.(shot));
      shake = Math.max(shake, effect?.shake ?? 0);
      dark = Math.max(dark, effect?.dark ?? 0);
    }
    const scene = shake || dark ? film.at(t, { shake: { x: Math.sin(t * 71) * shake, y: Math.cos(t * 89) * shake }, dark }) : calm;
    const shots = playing(scene);
    // Names of files that are read may cross the code of an edit, so the code goes on top.
    const reads = ({ animation }: (typeof shots)[number]) => animation.handles === "read";
    const ordered = [...shots.filter(reads), ...shots.filter((item) => !reads(item))];
    const play = (under: boolean) => {
      for (const { animation, shot } of ordered) {
        if ((animation.under ?? false) !== under) continue;
        g.save();
        pure(animation.id, () => animation.draw(g, shot));
        g.restore();
      }
    };
    const inWorld = (draw: () => void) => {
      g.save();
      g.translate(width / 2, height / 2);
      g.scale(scene.camera.zoom, scene.camera.zoom);
      g.translate(-scene.camera.x, -scene.camera.y);
      pure(id, draw);
      g.restore();
    };
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    g.save();
    if (over) hold(g, calm.frame, over.lens);
    g.save();
    pure(id, () => world.backdrop(g, scene));
    g.restore();
    inWorld(() => world.ground?.(g, scene));
    play(true);
    inWorld(() => world.files(g, scene));
    for (const agent of scene.agents) {
      if (agent.presence <= 0) continue;
      g.save();
      pure(id, () => world.agent(g, agent, scene));
      g.restore();
    }
    if (scene.crew) {
      const { crew } = scene;
      g.save();
      pure(id, () => (world.crew ? world.crew.draw(g, scene, crew) : crewStrip(g, scene, crew)));
      g.restore();
    }
    play(false);
    if (!over) credits(scene);
    g.restore();
  };

  const openings = (data.openings ?? []).flatMap(({ id: name, step, seconds }) => {
    const opening = packs.flatMap((pack) => pack.openings ?? []).find((item) => item.id === name);
    if (!opening) report(`there is no opening "${name}"`);
    return [{ opening, seconds, index: Math.max(0, board.steps.findIndex((item) => item.id === step)) }];
  });
  let copy: OffscreenCanvas | undefined;

  /** The frame as it is now, for an opening to cut up. Every frame makes it anew, so nothing is left of the one before. */
  const pictureOf = (): CanvasImageSource => {
    const { width, height } = g.canvas;
    copy ??= new OffscreenCanvas(width, height);
    copy.getContext("2d", { alpha: false })?.drawImage(g.canvas, 0, 0);
    return copy;
  };

  const drawOpening = (opening: Opening | undefined, index: number, p: number, seconds: number): void => {
    const moment = momentAt(film.slots[index] as { start: number; end: number }, p);
    const step = board.steps[index] as Step;
    const shotOf = (scene: Scene) => openingShot(step, scene, p, seconds, board.seed);
    const calm = shotOf(film.at(moment));
    const { shake = 0, dark = 0, lens = {} } = (opening && pure(opening.id, () => opening.affect?.(calm))) ?? {};
    drawFilm(moment, { shake, dark, lens: { at: calm.at, ...lens }, alone: opening?.alone ?? false });
    if (!opening) return;
    let picture: CanvasImageSource | undefined;
    const shot = { ...shotOf(dark ? film.at(moment, { shake: { x: 0, y: 0 }, dark }) : calm.scene), get picture() { return (picture ??= pictureOf()); } };
    g.save();
    pure(opening.id, () => opening.draw(g, shot));
    g.restore();
  };

  return (t) => {
    let left = t;
    for (const { opening, index, seconds } of openings) {
      if (left < seconds - SLACK) return drawOpening(opening, index, clamp(left / seconds), seconds);
      left -= seconds;
    }
    drawFilm(openings.length > 0 ? Math.max(0, left) : t);
  };
}

/**
 * Entry point of the rendered page. Waits for fonts, since text is measured,
 * then registers the film where the renderer looks for it: one paused
 * timeline whose only job is to say which moment to draw.
 */
export async function play(packs: Pack[], coreJoins = false): Promise<void> {
  const data = JSON.parse(document.getElementById("film-data")?.textContent ?? "") as FilmData;
  await Promise.all(data.theme.files.map((font) => document.fonts.load(`${font.weight} 40px "${font.family}"`)));
  const canvas = document.getElementById("scene") as HTMLCanvasElement;
  const draw = prepare(canvas.getContext("2d", { alpha: false }) as Brush, data, packs, coreJoins);
  const clock = { t: 0 };
  const length = Number(document.getElementById("root")?.dataset.duration);
  const timeline = gsap.timeline({ paused: true });
  timeline.to(clock, { t: length, duration: length, ease: "none", onUpdate: () => draw(clock.t) });
  draw(0);
  const registry = window as unknown as { __timelines?: Record<string, unknown> };
  registry.__timelines = { ...registry.__timelines, main: timeline };
}
