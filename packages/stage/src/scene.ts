/// <reference types="gsap" preserve="true" />
import type { Action, Beat, BeatOf, Level } from "@ekonte/schema";
import type { Frame } from "./frame.js";
import type { Rng } from "./rng.js";
import type { Theme } from "./theme.js";

export type Timeline = gsap.core.Timeline;

/** Data a scene cannot do without. Beats that lack it get another scene. */
export type Need = "output" | "hunks" | "paths" | "hits" | "status" | "others" | "keywords";

/** What the stage hands to a scene. */
export interface SceneContext {
  theme: Theme;
  frame: Frame;
  /** The only allowed source of randomness. */
  rng: Rng;
  /** Seconds the scene has. Animate as a share of this, not in fixed times. */
  seconds: number;
  spotlight: boolean;
}

/** Elements around a scene that it may move or decorate. */
export interface Surroundings {
  /** The scene's own canvas, 764 × 552. */
  art: HTMLElement;
  /** The panel around it. */
  panel: HTMLElement;
  /** Everything belonging to this beat, caption included. */
  cell: HTMLElement;
}

export interface SceneBuild {
  /** Markup for the canvas. Escape session text with `text()`. */
  html: string;
  /** Which panel color sits behind the scene. */
  panel?: "light" | "dark" | "none";
  /**
   * Adds the motion. Called once the markup is mounted and fonts are ready.
   * `tl` starts at 0 when the beat starts; `$` finds elements in the canvas.
   */
  timeline(tl: Timeline, $: (selector: string) => HTMLElement[], around: Surroundings): void;
}

/**
 * One way to show one kind of action.
 *
 * `build` must be a pure function of its arguments: no clocks, no
 * `Math.random`, no network. The stage enforces the first two and the page's
 * security policy the third.
 */
export interface Scene<A extends Action = Action> {
  /** `pack/name`. */
  id: string;
  handles: A;
  /** Values the beat's data must have, such as `{ class: "test", ok: false }`. */
  when?: Partial<BeatOf<A>["data"]>;
  level: Level;
  seconds: { min: number; ideal: number; max: number };
  needs?: Need[];
  build(beat: BeatOf<A>, context: SceneContext): SceneBuild;
}

/** Declares a scene, with `beat` typed by the action it handles. */
export const defineScene = <A extends Action>(scene: Scene<A>): Scene => scene as unknown as Scene;

/** What a pack draws around and behind its scenes. */
export interface World {
  /** Markup behind every beat, fixed to the frame. */
  backdrop?: string;
  /** Moves the camera to beat `index`; the cut lands at `at` seconds. */
  move?(tl: Timeline, camera: HTMLElement, index: number, at: number): void;
  /** Adds motion that spans the whole film. */
  timeline?(tl: Timeline, $: (selector: string) => HTMLElement[]): void;
}

/** Facts about the whole film, for a pack's world. */
export interface FilmContext {
  theme: Theme;
  frame: Frame;
  rng: Rng;
  duration: number;
  /** Beats with their start times. */
  beats: { beat: Beat; start: number }[];
}

/**
 * A set of scenes around one visual metaphor. Scenes it does not have come
 * from the core pack, so a pack with a single scene is already useful.
 */
export interface Pack {
  id: string;
  name: string;
  scenes: Scene[];
  /**
   * Styles for the whole film: panels, captions, and the pack's world. They
   * also apply around core scenes, so a borrowed scene still looks at home.
   */
  css?: string;
  /** Styles for the pack's own scenes. Class names cannot clash with other packs. */
  sceneCss?: string;
  world?(context: FilmContext): World;
}

export const definePack = (pack: Pack): Pack => pack;
