import { clamp, createRng, easeBack, fade, mix, write, type AgentState, type Box, type Brush, type FileInfo, type FileState, type Scene, type World } from "@ekonte/stage";
import { BOSS, HERO, sprite, STEP } from "./sprites.js";

/** Size of one pixel of the level's art, in world units. */
const PIXEL = 4;

/** Width of a tower. */
const WIDE = 64;

/** Height of a row of bricks. */
const BRICK = 16;

const rows = (lines: number) => (lines <= 0 ? 0 : clamp(Math.sqrt(lines) * 1.05, 1, 25));
const height = (lines: number) => rows(lines) * BRICK;

/** Most towers side by side on one floor. */
const across = (count: number, wide: boolean) => (wide ? Math.max(12, Math.ceil(Math.sqrt(count * 5.2))) : Math.max(7, Math.ceil(Math.sqrt(count * 1.9))));

const GAP = 12;
const STORY = 500;

/**
 * Lays the files out as a level: one tower per file, with a wider gap
 * between folders. A repo with many files gets several floors, so that the
 * towers stay large.
 */
function layout(files: FileInfo[], wide: boolean): Box[] {
  const places: Box[] = [];
  const line = [...files].sort((a, b) => a.group - b.group || a.index - b.index);
  const most = across(files.length, wide);
  const floors: FileInfo[][] = [];
  for (const file of line) {
    if (!floors.at(-1) || (floors.at(-1) as FileInfo[]).length >= most) floors.push([]);
    (floors.at(-1) as FileInfo[]).push(file);
  }
  for (const [story, members] of floors.entries()) {
    let x = 0;
    for (const [index, file] of members.entries()) {
      if (index > 0) x += members[index - 1]?.group === file.group ? WIDE + GAP : WIDE + GAP * 5;
      places[file.index] = { x, y: story * STORY, w: WIDE, h: 0 };
    }
    for (const file of members) (places[file.index] as Box).x -= x / 2;
  }
  return places;
}

/** Hills and clouds in flat blocks, each layer following the camera at its own pace. */
function backdrop(g: Brush, scene: Scene): void {
  const { width, height: tall } = scene.frame;
  const { scenery, light, theme, camera } = scene;
  const bands = 9;
  for (let band = 0; band < bands; band++) {
    g.fillStyle = mix(scenery.sky, scenery.horizon, band / (bands - 1));
    g.fillRect(0, (band * tall) / bands, width, tall / bands + 1);
  }
  const rng = createRng(17);
  for (let index = 0; index < 70; index++) {
    const [x, y, size, phase] = [rng() * width, rng() * tall * 0.7, rng.pick([4, 4, 8]), rng() * 3];
    g.fillStyle = fade("#ffffff", (Math.floor(scene.t * 2 + phase) % 3 === 0 ? 0.3 : 0.8) * clamp(1 - light * 2.5));
    g.fillRect(Math.round(x), Math.round(y), size, size);
  }
  const sun = { x: Math.round((width * 0.82) / 8) * 8, y: Math.round((tall * (1.1 - 0.9 * light)) / 8) * 8 };
  g.fillStyle = theme.colors.agent;
  for (let row = -7; row <= 7; row++) {
    const half = Math.round(Math.sqrt(56 - row * row)) * 10;
    if (half) g.fillRect(sun.x - half, sun.y + row * 10, half * 2, 11);
  }
  for (const [layer, speed] of [0.05, 0.14].entries()) {
    g.fillStyle = mix(scenery.horizon, scenery.ground, 0.35 + layer * 0.3);
    const step = 24;
    for (let x = 0; x < width; x += step) {
      const at = Math.floor((x + camera.x * camera.zoom * speed) / step);
      const hill = Math.abs(Math.sin(at * 0.09 + layer * 2)) * 150 + Math.abs(Math.sin(at * 0.031 + layer)) * 130;
      const top = Math.round((tall * (0.78 + layer * 0.09) - hill - camera.y * camera.zoom * speed * 0.3) / 12) * 12;
      g.fillRect(x, top, step + 1, tall - top);
    }
  }
}

function ground(g: Brush, scene: Scene): void {
  const { scenery } = scene;
  const stories = new Map<number, FileState[]>();
  for (const file of scene.files) stories.set(file.place.y, [...(stories.get(file.place.y) ?? []), file]);
  for (const [y, files] of stories) {
    const from = Math.min(...files.map((file) => file.place.x)) - 90;
    const to = Math.max(...files.map((file) => file.place.x)) + WIDE + 90;
    g.fillStyle = mix(scenery.ground, "#000000", 0.45);
    g.fillRect(from, y, to - from, 56);
    for (let x = from; x < to; x += 32) {
      g.fillStyle = mix(scenery.ground, "#000000", 0.3);
      g.fillRect(x + 4, y + 20, 24, 12);
      g.fillRect(x - 12, y + 38, 24, 12);
    }
    g.fillStyle = scenery.ground;
    g.fillRect(from, y, to - from, 14);
    for (let x = from; x < to; x += 16) g.fillRect(x, y + 14, 8, 6);
    // Folder names on signs in the ground.
    let last = "";
    for (const file of files.sort((a, b) => a.place.x - b.place.x)) {
      const name = file.dir.split("/").filter((part) => part !== "src").slice(-1)[0] ?? "";
      if (!name || file.dir === last) continue;
      last = file.dir;
      const members = files.filter((other) => other.dir === file.dir).length;
      const room = members * (WIDE + GAP);
      write(g, scene, name, file.place.x + 2, y + 34, { size: Math.min(17, room / (name.length * 0.62)), color: "#ffffff", weight: 800, scenery: true });
    }
  }
}

/** One tower. Its bricks are gray until the file is read, and new rows are green. */
function tower(g: Brush, scene: Scene, file: FileState): void {
  if (file.born <= 0) return;
  const { theme, light } = scene;
  const { x, y } = file.place;
  const known = Math.max(file.seen, file.created ? 1 : 0);
  const paint = theme.colors.files[file.group % theme.colors.files.length] as string;
  const base = mix(mix(mix("#4a4466", paint, 0.15 + 0.85 * known), "#000000", 0.3 * (1 - light)), theme.colors.bad, 0.6 * file.bad);
  const tall = rows(file.lines) * easeBack(file.born);
  const old = rows(Math.max(0, file.lines - file.fresh));
  const jolt = file.bad > 0.1 ? Math.round(Math.sin(scene.t * 60 + file.index)) * 2 * file.bad : 0;
  for (let row = 0; row < tall; row++) {
    const high = Math.min(1, tall - row) * BRICK;
    const top = y - row * BRICK - high;
    const color = row >= old - 0.5 && file.fresh > 0.5 ? mix(base, theme.colors.good, 0.85) : base;
    g.fillStyle = mix(color, "#000000", 0.42);
    g.fillRect(x + jolt, top, WIDE, high + 0.5);
    if (high < 6) continue;
    const shift = row % 2 ? WIDE / 4 : 0;
    for (let part = -1; part < 2; part++) {
      const [from, to] = [Math.max(0, part * (WIDE / 2) + shift), Math.min(WIDE, (part + 1) * (WIDE / 2) + shift)];
      if (to - from < 5) continue;
      g.fillStyle = color;
      g.fillRect(x + jolt + from + 1, top + 1, to - from - 2, high - 3);
      g.fillStyle = mix(color, "#ffffff", 0.28);
      g.fillRect(x + jolt + from + 1, top + 1, to - from - 2, 3);
    }
  }
  const cap = y - tall * BRICK;
  g.fillStyle = mix(file.heat > 0.1 ? mix(base, theme.colors.agent, file.heat) : base, "#ffffff", 0.35);
  g.fillRect(x + jolt - 4, cap - 6, WIDE + 8, 8);
  if (file.bad > 0.05) {
    const hop = Math.abs(Math.sin(scene.t * 7 + file.index)) * 14;
    sprite(g, theme, BOSS, x + WIDE / 2, cap - 10 - hop + (1 - file.bad) * -90, PIXEL * 1.1 * file.bad, Math.floor(scene.t * 3) % 2 === 0);
  }
}

/** The hero runs, hops, and blinks. Other agents are smaller heroes. */
function hero(g: Brush, agent: AgentState, scene: Scene): void {
  const pixel = PIXEL * scene.camera.zoom * (agent.id === "main" ? 1.35 : 1) * agent.presence;
  const bounce = agent.moving ? 0 : Math.abs(Math.sin(scene.t * 9)) * 3;
  if (agent.moving) {
    for (let back = 1; back <= 4; back++) {
      const at = scene.agentAt(agent.id, scene.t - back * 0.035);
      const size = pixel * (4 - back * 0.7);
      g.fillStyle = fade(scene.theme.colors.agent, 0.5 - back * 0.1);
      g.fillRect(at.x - size / 2, at.y - pixel * 6 - size / 2, size, size);
    }
  }
  sprite(g, scene.theme, agent.moving && Math.floor(scene.t * 12) % 2 ? STEP : HERO, agent.x, agent.y - bounce, pixel, agent.vx < 0);
}

/**
 * The arcade's world: the repo as a level of an old platform game. Every
 * file is a tower of bricks with a row for every few lines, the agent hops
 * from one to the next, and bugs sit on whatever a failing check is about.
 */
export const level: World = {
  layout: (files, { frame }) => layout(files, frame.size === "16:9"),
  box: ({ x, y }, lines) => ({ x, y: y - height(lines), w: WIDE, h: height(lines) }),
  zoom: { near: 1.9, far: 0.25 },
  travel: "hop",
  hover: 8,
  backdrop,
  ground,
  files(g, scene) {
    for (const file of scene.files) tower(g, scene, file);
  },
  agent: hero,
};
