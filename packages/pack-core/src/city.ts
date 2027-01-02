import { clamp, createRng, easeBack, fade, glow, mix, phaseShares, write, type AgentState, type Box, type Brush, type FileInfo, type FileState, type Point, type Scene, type World } from "@atogaki/stage";

/** Half the width of a grid cell on screen. The height is half of that. */
const CELL = 50;

/** Half the width of a building. */
const HALF = 37;

const FLOOR = 13;

/** Position of a grid cell in world units. */
const iso = (cx: number, cy: number): Point => ({ x: (cx - cy) * CELL, y: ((cx + cy) * CELL) / 2 });

/** The grid cell at a position. */
const cell = ({ x, y }: Point): Point => ({ x: (x / CELL + (2 * y) / CELL) / 2, y: ((2 * y) / CELL - x / CELL) / 2 });

/** Height of a building. Grows ever slower, so that long files stay in the picture. */
const height = (lines: number) => (lines <= 0 ? 0 : Math.min(330, 8 + 9.5 * Math.sqrt(lines)));

/**
 * Lays the files out as a city: a block per folder, streets in between.
 *
 * Blocks go in from the largest down, each as close to the middle as it
 * fits. Closeness counts the depth of the picture more than its width, which
 * is what makes the city as wide as the frame is.
 */
function layout(files: FileInfo[], wide: number): Box[] {
  const groups = Map.groupBy(files, (file) => file.group);
  const taken = new Set<string>();
  const places: Box[] = [];
  for (const members of [...groups.values()].sort((a, b) => b.length - a.length)) {
    const w = Math.ceil(Math.sqrt(members.length));
    const h = Math.ceil(members.length / w);
    let best = { cost: Infinity, x: 0, y: 0 };
    for (let x = -18; x <= 18; x++) {
      for (let y = -18; y <= 18; y++) {
        const [mx, my] = [x + w / 2, y + h / 2];
        const cost = (mx + my) ** 2 * wide + (mx - my) ** 2;
        if (cost >= best.cost) continue;
        let free = true;
        for (let i = 0; i < w && free; i++) for (let j = 0; j < h && free; j++) free = !taken.has(`${x + i},${y + j}`);
        if (free) best = { cost, x, y };
      }
    }
    for (let i = -1; i <= w; i++) for (let j = -1; j <= h; j++) taken.add(`${best.x + i},${best.y + j}`);
    for (const [nth, file] of members.entries()) {
      const spot = iso(best.x + (nth % w) + 0.5, best.y + Math.floor(nth / w) + 0.5);
      places[file.index] = { ...spot, w: HALF * 2, h: HALF };
    }
  }
  return places;
}

function polygon(g: Brush, points: Point[], color: string): void {
  g.beginPath();
  for (const [index, point] of points.entries()) index === 0 ? g.moveTo(point.x, point.y) : g.lineTo(point.x, point.y);
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

/** A flat slab covering grid cells, with a visible edge. */
function slab(g: Brush, from: Point, to: Point, thick: number, color: string, edge: string): void {
  const [top, right, bottom, left] = [iso(from.x, from.y), iso(to.x, from.y), iso(to.x, to.y), iso(from.x, to.y)] as [Point, Point, Point, Point];
  const down = (point: Point) => ({ x: point.x, y: point.y + thick });
  polygon(g, [left, bottom, down(bottom), down(left)], edge);
  polygon(g, [bottom, right, down(right), down(bottom)], mix(edge, "#000000", 0.2));
  polygon(g, [top, right, bottom, left], color);
}

function extent(files: FileState[]): { from: Point; to: Point } {
  const cells = files.map((file) => cell(file.place));
  return {
    from: { x: Math.min(...cells.map((at) => at.x)) - 0.5, y: Math.min(...cells.map((at) => at.y)) - 0.5 },
    to: { x: Math.max(...cells.map((at) => at.x)) + 0.5, y: Math.max(...cells.map((at) => at.y)) + 0.5 },
  };
}

function ground(g: Brush, scene: Scene): void {
  if (scene.files.length === 0) return;
  const { scenery, light } = scene;
  const all = extent(scene.files);
  const base = mix(scenery.ground, "#000000", 0.12);
  slab(g, { x: all.from.x - 0.9, y: all.from.y - 0.9 }, { x: all.to.x + 0.9, y: all.to.y + 0.9 }, 34, base, mix(base, "#000000", 0.35));
  for (const members of Map.groupBy(scene.files, (file) => file.group).values()) {
    const { from, to } = extent(members);
    const here = Math.max(...members.map((file) => file.born));
    if (here <= 0) continue;
    g.save();
    g.globalAlpha = here;
    slab(g, { x: from.x - 0.12, y: from.y - 0.12 }, { x: to.x + 0.12, y: to.y + 0.42 }, 5, mix(scenery.ground, "#ffffff", 0.1), mix(scenery.ground, "#000000", 0.25));
    const corner = iso(from.x, to.y + 0.27);
    g.transform(1, 0.5, 0, 1, corner.x, corner.y);
    const room = (to.x - from.x) * CELL - 4;
    const parts = (members[0]?.dir ?? "").split("/").filter((name) => name !== "src");
    while (parts.length > 1 && parts.join("/").length * 7.2 > room) parts.shift();
    const name = parts.join("/");
    write(g, scene, name, 2, 0, { size: Math.min(12, room / (Math.max(1, name.length) * 0.602)), color: scenery.line, weight: 800, scenery: true });
    g.restore();
  }
  // Long shadows early in the day, shorter ones later.
  for (const { place, lines, born } of scene.files) {
    const long = height(lines) * born * (1.05 - 0.55 * light);
    const [dx, dy] = [long * 0.8, long * 0.16];
    const { x, y } = place;
    polygon(g, [{ x: x - HALF, y }, { x, y: y - HALF / 2 }, { x: x + dx, y: y - HALF / 2 + dy }, { x: x + HALF + dx, y: y + dy }, { x: x + dx, y: y + HALF / 2 + dy }, { x, y: y + HALF / 2 }], fade("#0a0c1c", 0.06 + 0.16 * light));
  }
}

/** Whether a window is lit; the same answer for the same window every time. */
const lit = (file: number, floor: number, at: number) => ((file * 73 + floor * 151 + at * 211 + floor * at * 17) % 97) / 97;

/** Floors that a round of lights takes in at once, and how many it climbs in a second. */
const ROUND = 2.5;
const CLIMB = 16;

/**
 * One building. A file nobody has opened is gray and dark inside. Reading it
 * brings its color out and its lights on, new lines are fresh green floors,
 * and a failing check turns it red with the power out.
 *
 * @param checked from 0 to 1, whether somebody goes through it to see if
 * everything is as it should be. Then only the floors they are on are lit.
 */
function building(g: Brush, scene: Scene, file: FileState, checked: number): void {
  if (file.born <= 0) return;
  const { theme, scenery, light } = scene;
  const { colors } = theme;
  const tall = height(file.lines) * easeBack(file.born);
  const { x, y } = file.place;
  const known = Math.max(file.seen, file.created ? 1 : 0);
  const paint = colors.files[file.group % colors.files.length] as string;
  const shade = mix(mix(scenery.ground, "#20253f", 0.4), paint, (0.16 + 0.34 * known) * (0.75 + light) + 0.12 * file.heat);
  const wall = mix(shade, colors.bad, 0.55 * file.bad);
  const [left, right, roof] = [mix(wall, "#0a0d20", 0.42 - 0.1 * light), mix(wall, "#0a0d20", 0.2), mix(wall, "#ffffff", 0.12 + 0.12 * light)];
  const at = (dx: number, dy: number, up: number): Point => ({ x: x + dx, y: y + dy - up });
  const wrap = (low: number, high: number, a: string, b: string) => {
    polygon(g, [at(-HALF, 0, low), at(0, HALF / 2, low), at(0, HALF / 2, high), at(-HALF, 0, high)], a);
    polygon(g, [at(0, HALF / 2, low), at(HALF, 0, low), at(HALF, 0, high), at(0, HALF / 2, high)], b);
  };
  wrap(0, tall, left, right);
  const old = height(Math.max(0, file.lines - file.fresh));
  if (file.fresh > 0.5 && tall > old) wrap(old, tall, mix(left, colors.good, 0.75), mix(right, colors.good, 0.85));
  const on = (0.12 + 0.55 * known + 0.33 * file.heat) * (1 - file.bad) * (1 - 0.7 * checked);
  const bright = mix(colors.agent, "#ffffff", 0.25);
  // It starts at the door again and again, sooner in a low building.
  const round = ((scene.t * CLIMB) % (tall / FLOOR + ROUND * 2)) - ROUND;
  g.beginPath();
  const dark = new Path2D();
  for (let floor = 0; (floor + 1) * FLOOR + 4 < tall; floor++) {
    for (let column = 0; column < 6; column++) {
      const face = column < 3 ? -1 : 1;
      const u = ((column % 3) + 0.24) / 3;
      const v = u + 0.17;
      const [ax, bx] = face < 0 ? [-HALF * (1 - u), -HALF * (1 - v)] : [HALF * u, HALF * v];
      const [ay, by] = [(HALF / 2) * (1 - Math.abs(ax) / HALF), (HALF / 2) * (1 - Math.abs(bx) / HALF)];
      const low = floor * FLOOR + 6;
      const path = lit(file.index, floor, column) < on || (checked > 0.5 && Math.abs(floor - round) < ROUND) ? g : dark;
      path.moveTo(x + ax, y + ay - low);
      path.lineTo(x + bx, y + by - low);
      path.lineTo(x + bx, y + by - low - 6);
      path.lineTo(x + ax, y + ay - low - 6);
      path.closePath();
    }
  }
  g.fillStyle = bright;
  g.fill();
  g.fillStyle = fade("#0a0d20", 0.32);
  g.fill(dark);
  const top = file.fresh > 0.5 ? mix(roof, colors.good, Math.min(0.8, file.fresh / 20)) : roof;
  polygon(g, [at(0, -HALF / 2, tall), at(HALF, 0, tall), at(0, HALF / 2, tall), at(-HALF, 0, tall)], top);
}

/** The sky, with stars that fade and a sun that climbs with the work and sinks when it breaks. */
function backdrop(g: Brush, scene: Scene): void {
  const { width, height: tall } = scene.frame;
  const { scenery, light, theme } = scene;
  const sky = g.createLinearGradient(0, 0, 0, tall);
  sky.addColorStop(0, scenery.sky);
  sky.addColorStop(1, scenery.horizon);
  g.fillStyle = sky;
  g.fillRect(0, 0, width, tall);
  const rng = createRng(41);
  for (let index = 0; index < 90; index++) {
    const [x, y, size, phase] = [rng() * width, rng() * tall * 0.75, 1 + rng() * 2, rng() * 6];
    g.fillStyle = fade("#ffffff", (0.5 + 0.3 * Math.sin(scene.t * 2 + phase)) * clamp(1 - light * 2.2));
    g.fillRect(x, y, size, size);
  }
  const sun = { x: width * 0.8, y: tall * (1.12 - 0.9 * light) };
  const color = mix(theme.colors.agent, "#fff6dc", light);
  glow(g, sun, Math.min(width, tall) * 0.7, color, 0.25 + 0.35 * light);
  g.fillStyle = color;
  g.beginPath();
  g.arc(sun.x, sun.y, Math.min(width, tall) * 0.07, 0, Math.PI * 2);
  g.fill();
}

/** Seconds that exploring has to last for the drone to turn on its searchlight. */
const SEARCH = 2;

/** The light with which the drone looks for something at night: a cone that swings over the roofs below it. By day there is little to see of it. */
function searchlight(g: Brush, scene: Scene, { x, y, presence }: AgentState, size: number): void {
  const strength = phaseShares(scene, { least: SEARCH, fade: 0.5 }).explore * presence * (1 - 0.7 * scene.light);
  if (strength <= 0) return;
  const color = mix(scene.theme.colors.agent, "#ffffff", 0.6);
  const long = 250 * clamp(scene.camera.zoom, 0.75, 1.5);
  const swing = 0.42 * Math.sin(scene.t * 2.3);
  const foot = { x: x + Math.sin(swing) * long, y: y + Math.cos(swing) * long };
  const wide = long * 0.36;
  g.save();
  g.globalCompositeOperation = "lighter";
  const beam = g.createLinearGradient(x, y, foot.x, foot.y);
  beam.addColorStop(0, fade(color, 0.5 * strength));
  beam.addColorStop(1, fade(color, 0.1 * strength));
  g.fillStyle = beam;
  g.beginPath();
  g.moveTo(x - size * 0.4, y);
  g.lineTo(foot.x - wide, foot.y);
  g.ellipse(foot.x, foot.y, wide, wide * 0.42, 0, Math.PI, 0, true);
  g.lineTo(x + size * 0.4, y);
  g.closePath();
  g.fill();
  g.beginPath();
  g.ellipse(foot.x, foot.y, wide, wide * 0.42, 0, 0, Math.PI * 2);
  g.fillStyle = fade(color, 0.2 * strength);
  g.fill();
  g.restore();
}

/** A small drone with a light trail. It leans into its flight. */
function drone(g: Brush, agent: AgentState, scene: Scene): void {
  const { colors } = scene.theme;
  const main = agent.id === "main";
  const color = main ? colors.agent : (agent.color ?? colors.look);
  const size = clamp(scene.camera.zoom, 0.75, 1.5) * (main ? 17 : 12) * agent.presence;
  const y = agent.y + Math.sin(scene.t * 5 + agent.x * 0.01) * 4;
  if (main) searchlight(g, scene, { ...agent, y }, size);
  for (let back = 9; back > 0; back--) {
    const [a, b] = [scene.agentAt(agent.id, scene.t - back * 0.022), scene.agentAt(agent.id, scene.t - (back - 1) * 0.022)];
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.lineCap = "round";
    g.lineWidth = size * 0.75 * (1 - back / 10);
    g.strokeStyle = fade(color, 0.55 * (1 - back / 10));
    g.stroke();
  }
  glow(g, { x: agent.x, y }, size * 5, color, 0.8);
  g.translate(agent.x, y);
  g.rotate(clamp(agent.vx / 5000, -0.45, 0.45));
  g.strokeStyle = mix(colors.panel, "#ffffff", 0.15);
  g.lineWidth = size * 0.22;
  g.beginPath();
  g.moveTo(-size * 1.5, -size * 0.7);
  g.lineTo(size * 1.5, -size * 0.7);
  g.stroke();
  for (const side of [-1, 1]) {
    g.beginPath();
    g.ellipse(side * size * 1.5, -size * 0.95, size * (0.55 + 0.45 * Math.abs(Math.sin(scene.t * 40 + side))), size * 0.13, 0, 0, Math.PI * 2);
    g.fillStyle = fade(colors.onPanel, 0.75);
    g.fill();
  }
  g.beginPath();
  g.roundRect(-size, -size * 0.75, size * 2, size * 1.5, size * 0.6);
  g.fillStyle = color;
  g.fill();
  g.beginPath();
  g.roundRect(-size * 0.62, -size * 0.38, size * 1.24, size * 0.76, size * 0.3);
  g.fillStyle = colors.panel;
  g.fill();
  g.fillStyle = colors.onPanel;
  const look = clamp(agent.vx / 900, -1, 1) * size * 0.16;
  for (const eye of [-0.26, 0.26]) g.fillRect(eye * size + look - size * 0.08, -size * 0.17, size * 0.17, size * 0.34);
}

/**
 * The core pack's world: the repo as a city. Each folder is a block and each
 * file a building with a floor for every few lines. Work starts before
 * sunrise and ends in daylight. What was changed is gone through floor by
 * floor while the agent checks its work.
 */
export const city: World = {
  layout: (files, { frame }) => layout(files, { "16:9": 3.4, "1:1": 1.7, "9:16": 0.45 }[frame.size]),
  box: ({ x, y }, lines) => ({ x: x - HALF, y: y - HALF / 2 - height(lines), w: HALF * 2, h: height(lines) + HALF }),
  zoom: { near: 2.1, far: 0.3 },
  travel: "fly",
  hover: 34,
  backdrop,
  ground,
  files(g, scene) {
    const { verify } = phaseShares(scene, { fade: 0.1 });
    const changed = new Set(scene.steps.flatMap(({ step, start }) => (step.action === "edit" && start <= scene.t ? [step.data.path] : [])));
    for (const file of [...scene.files].sort((a, b) => a.place.y - b.place.y)) building(g, scene, file, changed.has(file.path) ? verify : 0);
  },
  agent: drone,
};
