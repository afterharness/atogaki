import type { Action, Deed, Phase, Size, Slot, Step, StepOf } from "@atogaki/schema/browser";
import type { Rng } from "./rng.js";
import type { Theme } from "./theme.js";

export interface Point {
  x: number;
  y: number;
}

export interface Box extends Point {
  w: number;
  h: number;
}

export interface Frame {
  size: Size;
  width: number;
  height: number;
  /**
   * The part that stays in sight wherever the film is shown. Everything that
   * has to be read belongs in it, while the world fills the whole frame.
   */
  safe: Box;
}

/**
 * An upright film is mostly watched in the feeds of Shorts, Reels, and TikTok,
 * which put their own text and buttons over the top, the bottom, and the right
 * of it. None of them says exactly where for videos that are not ads, so these
 * margins cover what all three usually take. Both sides get the same, so that
 * the middle of the safe part is that of the frame.
 */
export const FRAMES: Record<Size, Frame> = {
  "16:9": { size: "16:9", width: 1920, height: 1080, safe: { x: 0, y: 0, w: 1920, h: 1080 } },
  "1:1": { size: "1:1", width: 1080, height: 1080, safe: { x: 0, y: 0, w: 1080, h: 1080 } },
  "9:16": { size: "9:16", width: 1080, height: 1920, safe: { x: 108, y: 220, w: 864, h: 1300 } },
};

/**
 * The part of a frame for everything that has to be read: inside the safe
 * part, and at least `margin` pixels away from the edges of the frame.
 */
export function safeArea({ width, height, safe }: Frame, margin = 36): Box {
  const [x, y] = [Math.max(safe.x, margin), Math.max(safe.y, margin)];
  return { x, y, w: Math.min(safe.x + safe.w, width - margin) - x, h: Math.min(safe.y + safe.h, height - margin) - y };
}

/** Lower edge of that part: how far down something to read may reach. */
export const safeBottom = (frame: Frame, margin = 36): number => Math.min(frame.safe.y + frame.safe.h, frame.height - margin);

/** What is known about a file before the film starts. */
export interface FileInfo {
  path: string;
  name: string;
  /** Folder, or an empty string. */
  dir: string;
  /** Position among all files, in order of first appearance. */
  index: number;
  /** Position of its folder among all folders. */
  group: number;
  /** The session created it, so it is not there at first. */
  created: boolean;
  /** Lines at the beginning and at the end. */
  before: number;
  after: number;
  /** Whether no step reads, finds, or changes it, so it is only there. */
  idle: boolean;
}

/** A file at one moment. */
export interface FileState extends FileInfo {
  /** Where the world put it, in world units. */
  place: Box;
  /** The space it takes up right now, in world units and on screen. */
  box: Box;
  view: Box;
  /** Lines right now, moving smoothly while an edit plays. */
  lines: number;
  /** 0 until a created file appears, then 1. */
  born: number;
  /** 0 for a file nobody has looked at, 1 for a known one. */
  seen: number;
  /** 1 while an agent is at it, cooling down afterwards. */
  heat: number;
  /** What the heat comes from. */
  touch: "read" | "edit" | "none";
  /** Lines gained in the latest edit that are still fresh, fading to 0. */
  fresh: number;
  /** 1 while a failing check points at it. */
  bad: number;
}

/** An agent at one moment. Position is on screen. */
export interface AgentState extends Point {
  id: string;
  name: string;
  /** 0 when it is not there. Also its size while it appears. */
  presence: number;
  /** Direction of travel in pixels per second. */
  vx: number;
  vy: number;
  /** Whether it is on the way to somewhere. */
  moving: boolean;
  /** The color a subagent has in the overview of its team. */
  color?: string;
}

/** A subagent at one moment, as its team's overview shows it. */
export interface CrewMember {
  id: string;
  name: string;
  /** Position among all subagents of the film. */
  index: number;
  /** Stands for it in the overview and in the world. */
  color: string;
  /** 0 until it is started, then 1. */
  presence: number;
  /** What it is doing, or did last. Missing until it has done something. */
  now?: { action: Deed["action"]; text: string; ok: boolean | undefined; p: number; age: number };
  /** 1 once it has nothing left to do. */
  done: number;
  /** Lines it has changed so far. */
  added: number;
  removed: number;
  /** Everything it has done so far, with times in the film. */
  past: { start: number; end: number; action: Deed["action"]; ok: boolean | undefined }[];
}

/** Subagents that work at the same time, whichever of them the film is following. */
export interface Crew {
  /** Moves from 0 to 1 as the overview appears, and back as it leaves. */
  presence: number;
  /** The team's time in the film. */
  start: number;
  end: number;
  /** Everyone who is part of it at some point, so that places stay the same. */
  members: CrewMember[];
}

/** Everything about one moment of the film. */
export interface Scene {
  /** Whether names and code are hidden, so there is nothing to read. */
  abstract: boolean;
  /** Id of the pack whose world this is. */
  world: string;
  /** Every step of the film with its time, for what stays on screen after it. */
  steps: (Slot & { step: Step })[];
  t: number;
  duration: number;
  /** Share of the film that has passed. */
  progress: number;
  frame: Frame;
  theme: Theme;
  /** Scenery colors for this moment. */
  scenery: Theme["start"];
  /** From 0 at the start to 1 at the end; drops while a check is failing. */
  light: number;
  /** −1 right after a failure, 1 right after a pass, otherwise near 0. */
  mood: number;
  /**
   * What the film is busy with, going by the latest step that says so, and the
   * seconds since that began, to fade into it. Missing until there is one, and
   * in films that were planned before steps had a phase.
   */
  phase?: { name: Phase; age: number };
  camera: Point & { zoom: number };
  /** What the world planned, if it is one that plans a course. */
  course?: Course;
  /** The part of the frame that code keeps to, if the world sets one aside. */
  board?: Box;
  /**
   * Pixels at the top of the frame that panels and tags keep below: what the
   * overview of a team takes up, and in an upright frame at least the part
   * above the safe one.
   */
  inset: number;
  /** The subagents at work, while there are at least two. */
  crew?: Crew;
  files: FileState[];
  agents: AgentState[];
  file(path: string): FileState | undefined;
  /** Where an agent was at another moment, on today's screen. For trails. */
  agentAt(id: string, t: number): Point;
}

/** One animation at one moment. All positions are on screen, in pixels. */
export interface Shot<A extends Action = Action> {
  /** Progress from 0 to 1. */
  p: number;
  /** 0 while playing, then up to 1 during the short tail in which to fade out. */
  out: number;
  /** Seconds since the start. */
  age: number;
  seconds: number;
  step: StepOf<A>;
  data: StepOf<A>["data"];
  agent: AgentState;
  /** Files this step visits, in order, each with its own progress. */
  visits: { file: FileState; p: number }[];
  scene: Scene;
  frame: Frame;
  theme: Theme;
  /** Restarts for every frame, so the same calls give the same numbers. */
  rng: Rng;
}

export type Brush = CanvasRenderingContext2D;

/**
 * One way to show one kind of action, drawn over the scene as it plays.
 *
 * `draw` runs for every frame and must depend on nothing but the shot. It
 * does not have to move the agent, grow a file, or steer the camera: the
 * stage does that from the storyboard, whichever animations are in use.
 */
export interface Animation<A extends Action = Action> {
  /** `pack/name`. */
  id: string;
  handles: A;
  /** Values the step's data must have, such as `{ ok: false }`. */
  when?: Partial<StepOf<A>["data"]>;
  /** Lists in the data that must not be empty, such as `lines`. */
  needs?: string[];
  /** Only for the turning point of the film. */
  spotlight?: boolean;
  /**
   * `true` for an animation made for abstract mode, which plays nowhere else
   * and goes before others there. `false` for one that is about reading the
   * text, which never plays in abstract mode.
   */
  abstract?: boolean;
  /** Shortest step it can play in, in seconds. */
  min?: number;
  /** Draw on the ground, underneath the files. */
  under?: boolean;
  draw(g: Brush, shot: Shot<A>): void;
  /** Shakes the camera, in pixels, or darkens the scene, from 0 to 1. */
  affect?(shot: Shot<A>): { shake?: number; dark?: number };
}

/** Declares an animation, with `data` typed by the action it handles. */
export const defineAnimation = <A extends Action>(animation: Animation<A>): Animation => animation as unknown as Animation;

/**
 * One moment of a cold open. The film is drawn underneath, at the moment that
 * the opening shows, and slower than it will be later on.
 */
export interface OpeningShot {
  /** Progress from 0 to 1. What follows is a hard cut to the first step. */
  p: number;
  /** Seconds since the start. */
  age: number;
  seconds: number;
  /** The step that is shown. */
  step: Step;
  /** What kind of moment it is: a failing command, something done well, or how it all ended. */
  kind: "failure" | "change" | "result";
  /** What the step says in one line, large enough to fill a frame with: an error, the name of a file, or the lines that changed. */
  words: string;
  /** What belongs below it in small, such as the command that failed. May be empty. */
  note: string;
  /** The color of the moment: bad for a failure, good for a good end, and that of the agent otherwise. */
  tone: string;
  /** Where it happens on screen, inside the safe part of the frame. */
  at: Point;
  /** The film underneath, without the opening. Draw parts of it somewhere else to cut, shift, or break the picture. */
  picture: CanvasImageSource;
  scene: Scene;
  frame: Frame;
  theme: Theme;
  /** Restarts for every frame, so the same calls give the same numbers. */
  rng: Rng;
}

/** How a cold open holds the camera on the finished picture, whatever the world does with its own. */
export interface Lens {
  /** How much closer, from 1 up. */
  zoom?: number;
  /** What it closes in on, which stays where it is on screen. The place of the moment unless given. */
  at?: Point;
  /** Tilts the picture, in radians. It is enlarged as far as needed to keep the corners filled. */
  turn?: number;
}

/**
 * One way to open a film cold, drawn over the moment that is shown. Its very
 * first frame is the cover of the video wherever it is shared, so that one
 * has to be a strong picture already.
 */
export interface Opening {
  /** `pack/name`. */
  id: string;
  /** Leaves out the animation of the step that is shown, so that only the world is underneath. */
  alone?: boolean;
  draw(g: Brush, shot: OpeningShot): void;
  /** Shakes the camera, in pixels, darkens the scene, from 0 to 1, or holds a lens over the picture. */
  affect?(shot: Omit<OpeningShot, "picture">): { shake?: number; dark?: number; lens?: Lens };
}

/** Declares a cold open. */
export const defineOpening = (opening: Opening): Opening => opening;

/** Facts for a world to plan its layout with. */
export interface Plan {
  frame: Frame;
  theme: Theme;
  rng: Rng;
}

/** One visit to a file, or a change to it on the side, with its time in the film. */
export interface Stop {
  path: string;
  /** Index of the step it belongs to. */
  step: number;
  /** `also` is a file that changes along with the step's own. */
  kind: "read" | "search" | "edit" | "also";
  start: number;
  end: number;
}

/** What a course is planned from. */
export interface CoursePlan extends Plan {
  steps: Scene["steps"];
  stops: Stop[];
  files: FileInfo[];
  duration: number;
}

/**
 * A way through a world that is planned for the whole film at once, for
 * worlds in which everybody keeps moving. It takes over what the stage does
 * otherwise: sending agents to files and pointing the camera at them. All
 * positions are in world units, and all of it must depend on `t` alone.
 */
export interface Course {
  /** Where an agent is. */
  agent(id: string, t: number): Point;
  /** Where a file is. It may be somewhere else every time it is needed. */
  place(file: FileInfo, t: number): Box;
  camera(t: number): Point & { zoom: number };
}

/**
 * The one place the whole film happens in. It decides what files look like
 * and where they are; the stage tells it what state they are in.
 */
export interface World {
  /** Gives every file a place, in units of the world's own choosing. */
  layout(files: FileInfo[], plan: Plan): Box[];
  /** The space a file takes up at a given number of lines. */
  box(place: Box, lines: number, file: FileInfo): Box;
  /**
   * Moves the places as created files appear. `born` has a number from 0 to 1
   * for each file. Without this, every file keeps its place from the start.
   */
  arrange?(files: FileInfo[], born: number[], places: Box[]): Box[];
  /**
   * For a world that is one fixed picture with a list of files in it. World
   * units are screen pixels, the list begins at 0, and the camera only moves it
   * up and down, between these margins at the top and bottom of the safe part
   * of the frame.
   */
  scroll?: { top: number; bottom: number };
  /** Plans the way through the whole film, instead of `layout` and the stage's own camera. */
  course?(plan: CoursePlan): Course;
  /**
   * Sets a part of the frame aside for code, so that it stays put while the
   * world moves by. `inset` is what panels keep clear of at the top, as in a scene.
   */
  board?(frame: Frame, inset: number): Box;
  /**
   * The overview of all subagents, while several are at work. `room` is how
   * much of the top of the frame it needs for a number of them, counted from
   * the edge of the frame, and `draw`
   * goes over the world but under the animations, in screen pixels. Without
   * this, the stage shows a strip along the top.
   */
  crew?: { room(frame: Frame, count: number): number; draw(g: Brush, scene: Scene, crew: Crew): void };
  /** Closest and widest view, in screen pixels per world unit. */
  zoom: { near: number; far: number };
  /** Whether agents fly over the files, or walk on them. */
  travel?: "fly" | "hop";
  /** How far above a file's top edge agents stay, in world units. */
  hover?: number;
  /** Fills the frame, before the camera is applied. */
  backdrop(g: Brush, scene: Scene): void;
  /** What lies under the files, in world units. */
  ground?(g: Brush, scene: Scene): void;
  /** The files, in world units. */
  files(g: Brush, scene: Scene): void;
  /** One agent, in screen pixels. */
  agent(g: Brush, agent: AgentState, scene: Scene): void;
}

/** A world, a set of animations, and ways to open a film cold. A pack may bring any of them. */
export interface Pack {
  id: string;
  name: string;
  world?: World;
  animations: Animation[];
  openings?: Opening[];
}

export const definePack = (pack: Pack): Pack => pack;
