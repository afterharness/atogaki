import { clamp, createRng, defineOpening, easeInOut, easeOut, fade, glow, headline, mix, part, ring, rounded, safeArea, vignette, type Brush, type OpeningShot, type Point } from "@atogaki/stage";

/** The cold opens of the city: the lights go out, or the camera races up a tower or down a street. */

/** Covers the picture, except for what `clear` leaves out with its path. */
function night(g: Brush, { frame, theme }: OpeningShot, alpha: number, clear?: () => void): void {
  g.beginPath();
  g.rect(0, 0, frame.width, frame.height);
  clear?.();
  g.fillStyle = fade(mix(theme.start.sky, "#000000", 0.55), alpha);
  g.fill("evenodd");
}

/** How bright the lights are as they fail: two stutters, and then nothing. */
const failing = (p: number): number => (p < 0.1 ? 1 : p < 0.16 ? 0.15 : p < 0.42 ? 0.8 : p < 0.5 ? 0.1 : p < 0.72 ? 0.55 : 0);

/**
 * The power fails all over the city. Only the place it is about keeps its
 * light, and in the end there is nothing left but the words.
 */
export const powerCut = defineOpening({
  id: "core/power-cut",
  alone: true,
  draw(g, shot) {
    const { p, at, tone, frame } = shot;
    const light = failing(p);
    const r = Math.min(frame.width, frame.height) * (0.36 - 0.05 * easeOut(p));
    const picture = shot.picture;
    night(g, shot, 0.95 - 0.8 * light);
    if (p < 0.72) {
      // What keeps its light is put back from before it got dark.
      g.save();
      g.beginPath();
      g.arc(at.x, at.y, r, 0, Math.PI * 2);
      g.clip();
      g.drawImage(picture, 0, 0);
      g.restore();
      ring(g, at, r, 5, fade(tone, 0.9));
      glow(g, at, r * 1.7, tone, 0.9);
    }
    headline(g, shot, { color: mix(tone, "#ffffff", 0.35 + 0.5 * light), most: 210, shade: "rgba(0,0,0,0.95)" });
  },
  affect: ({ p }) => ({ dark: 1, shake: 9 * (1 - part(p, 0, 0.25)), lens: { zoom: 1.35 + 0.12 * p } }),
});

/** A stable number from 0 to 1 for a window, a tower, or whatever else has a few whole numbers. */
const noise = (...keys: number[]): number => createRng(...keys)();

/** The agent: the small drone that flies over the city, `size` pixels from rotor to rotor. */
function drone(g: Brush, { theme, age }: OpeningShot, at: Point, size: number, lean = 0): void {
  const { agent, panel, onPanel } = theme.colors;
  glow(g, at, size * 1.9, agent, 0.9);
  g.save();
  g.translate(at.x, at.y);
  g.rotate(lean);
  g.fillStyle = panel;
  rounded(g, { x: -size * 0.36, y: -size * 0.2, w: size * 0.72, h: size * 0.06 }, size * 0.03);
  g.fill();
  const blade = size * (0.2 + 0.06 * Math.sin(age * 70));
  g.fillStyle = fade(onPanel, 0.7);
  for (const side of [-1, 1]) {
    rounded(g, { x: side * size * 0.33 - blade, y: -size * 0.27, w: blade * 2, h: size * 0.045 }, size * 0.02);
    g.fill();
  }
  g.fillStyle = agent;
  rounded(g, { x: -size * 0.24, y: -size * 0.17, w: size * 0.48, h: size * 0.36 }, size * 0.11);
  g.fill();
  g.fillStyle = panel;
  rounded(g, { x: -size * 0.17, y: -size * 0.09, w: size * 0.34, h: size * 0.19 }, size * 0.07);
  g.fill();
  g.fillStyle = onPanel;
  for (const side of [-1, 1]) {
    rounded(g, { x: side * size * 0.07 - size * 0.02, y: -size * 0.045, w: size * 0.04, h: size * 0.1 }, size * 0.02);
    g.fill();
  }
  g.restore();
}

/** How many floors the tower has, and where on screen the camera holds the one it is at. */
const FLOORS = 30;

/**
 * Up the front of a tower at night, faster and faster, while its windows light
 * up floor by floor. Then there are no more floors, and there is the whole sky.
 */
export const ascent = defineOpening({
  id: "core/ascent",
  alone: true,
  draw(g, shot) {
    const { p, frame, theme } = shot;
    const { width, height } = frame;
    const { colors, start, finish } = theme;
    const area = safeArea(frame, 0);
    const c = { x: width / 2, y: area.y + area.h * 0.5 };
    const floor = Math.min(width, height) * 0.17;
    const risen = (5 + easeInOut(0.1 + 0.9 * p) * (FLOORS - 2.6)) * floor;
    const dawn = part(p, 0.55, 1);
    const sky = g.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, mix(start.sky, "#000000", 0.25));
    sky.addColorStop(1, mix(start.horizon, finish.horizon, 0.55 * dawn));
    g.fillStyle = sky;
    g.fillRect(0, 0, width, height);
    for (let star = 0; star < 70; star++) {
      g.fillStyle = fade(colors.onPanel, 0.15 + 0.5 * noise(star, 3));
      g.fillRect(noise(star, 1) * width, (noise(star, 2) * height * 1.4 + risen * 0.02) % height, 3, 3);
    }
    glow(g, { x: c.x, y: height * 1.02 }, Math.max(width, height) * 0.75, finish.horizon, 0.9 * dawn);

    /** A tower seen from the front. Those further back move less, and are darker. */
    const tower = (x: number, wide: number, high: number, near: number, color: string, key: number): void => {
      const tall = Math.round(high);
      const step = floor * near;
      const base = c.y + height * 0.36 + risen * near;
      const roof = base - tall * step;
      const columns = Math.max(3, Math.round(wide / (step * 0.72)));
      if (roof > height) return;
      const wall = g.createLinearGradient(x - wide / 2, 0, x + wide / 2, 0);
      const dark = mix(color, start.sky, 0.42 + 0.45 * (1 - near));
      wall.addColorStop(0, dark);
      wall.addColorStop(0.5, mix(dark, color, 0.18 * near));
      wall.addColorStop(1, mix(dark, "#000000", 0.35));
      g.fillStyle = wall;
      g.fillRect(x - wide / 2, roof, wide, Math.max(0, base - roof));
      g.fillStyle = mix(color, colors.onPanel, 0.3 * near);
      g.fillRect(x - wide / 2 - 8 * near, roof - step * 0.16, wide + 16 * near, step * 0.16);
      const first = Math.max(0, Math.floor((base - height) / step));
      for (let level = first; level < Math.min(tall, (base + step) / step); level++) {
        const y = base - (level + 0.8) * step;
        // The light runs ahead of the camera.
        const lit = near < 1 ? 1 : clamp((risen / floor + 2.4 - level) / 2);
        for (let column = 0; column < columns; column++) {
          const isOn = noise(key, level, column) < (near < 1 ? 0.35 : 0.82);
          const w = (wide / columns) * 0.56;
          const left = x - wide / 2 + (wide / columns) * (column + 0.22);
          g.fillStyle = isOn ? mix(mix(dark, "#000000", 0.4), mix(colors.agent, "#ffffff", 0.25 * noise(key, column, level)), lit * (near < 1 ? 0.55 * near : 0.95)) : mix(dark, "#000000", 0.4);
          g.fillRect(left, y, w, step * 0.58);
        }
      }
    };
    const files = colors.files;
    const wide = Math.min(width * 0.62, height * 0.5);
    for (let back = 0; back < 9; back++) tower(width * ((back + 0.5) / 9 + 0.06 * (noise(back, 9) - 0.5)), wide * (0.34 + 0.14 * noise(back, 8)), FLOORS * (0.9 + 0.55 * noise(back, 7)), 0.34, files[back % files.length] as string, back + 20);
    for (const side of [-1, 1]) tower(c.x + side * wide * 0.98, wide * 0.66, FLOORS * (side < 0 ? 0.86 : 0.97), 0.66, files[side < 0 ? 4 : 1] as string, side + 50);
    tower(c.x, wide, FLOORS, 1, files[2] as string, 1);
    const ahead = risen + height * (0.05 + 0.1 * easeOut(part(p, 0.7, 1)));
    drone(g, shot, { x: c.x + Math.sin(p * 7) * wide * 0.3 * (1 - part(p, 0.75, 1)), y: c.y + risen - ahead }, Math.min(width, height) * 0.16, Math.cos(p * 7) * 0.22 * (1 - part(p, 0.75, 1)));
    vignette(g, frame, c, mix(start.sky, "#000000", 0.6), 0.75 * (1 - 0.6 * dawn));
  },
});

/** How long the street is, how much of it the camera gets through, and how deep a house is. */
const STREET = 20;
const DRIVES = 9;
const HOUSE = 1.25;

/**
 * Low over a street at night, between two rows of towers and right behind the
 * drone, towards the morning at its end.
 */
export const canyon = defineOpening({
  id: "core/canyon",
  alone: true,
  draw(g, shot) {
    const { p, frame, theme } = shot;
    const { width, height } = frame;
    const { colors, start, finish } = theme;
    const area = safeArea(frame, 0);
    const way = (q: number) => DRIVES * (0.35 * q + 0.65 * q ** 2);
    const gone = way(p);
    const lean = Math.sin(p * 5.2) * 0.13;
    const scale = Math.min(width, height) * 0.95;
    const c = { x: width / 2, y: area.y + area.h * 0.56 };
    const half = width > height ? 0.95 : 0.62;
    const at = (x: number, y: number, z: number): Point & { k: number } => {
      const k = scale / Math.max(0.16, z - gone + 0.7);
      return { x: (x - Math.sin(p * 5.2) * 0.14) * k, y: (0.42 - y) * k, k };
    };
    const night = mix(start.sky, "#000000", 0.45);
    g.fillStyle = night;
    g.fillRect(0, 0, width, height);
    g.translate(c.x, c.y);
    g.rotate(lean);
    const far = Math.hypot(width, height);
    const end = at(0, 0.42, STREET + 5);
    const sky = g.createRadialGradient(end.x, end.y, 0, end.x, end.y, far * 0.5);
    sky.addColorStop(0, mix(finish.horizon, colors.agent, 0.35));
    sky.addColorStop(0.12, mix(start.horizon, finish.horizon, 0.45));
    sky.addColorStop(0.5, start.horizon);
    sky.addColorStop(1, night);
    g.fillStyle = sky;
    g.fillRect(-far, -far, far * 2, far * 2);

    const road = (x: number, z1: number, z2: number, wide: number, color: string): void => {
      const [a, b] = [at(x, 0, z1), at(x, 0, z2)];
      g.beginPath();
      g.moveTo(a.x - wide * a.k, a.y);
      g.lineTo(b.x - wide * b.k, b.y);
      g.lineTo(b.x + wide * b.k, b.y);
      g.lineTo(a.x + wide * a.k, a.y);
      g.fillStyle = color;
      g.fill();
    };
    road(0, gone - 0.5, STREET + 5, half, mix(start.ground, "#000000", 0.35));
    for (let mark = Math.floor(gone * 1.6) - 1; mark < STREET * 1.6; mark++) if (mark % 2 === 0) road(0, Math.max(gone - 0.5, mark / 1.6), (mark + 1) / 1.6, 0.018, fade(colors.agent, 0.75));

    for (let row = Math.ceil(STREET / HOUSE); row >= 0; row--) {
      const [z1, z2] = [row * HOUSE, row * HOUSE + HOUSE * 0.86];
      if (z2 - gone + 0.7 < 0.2) continue;
      const haze = clamp((z1 - gone) / STREET);
      for (const side of [-1, 1]) {
        const key = row * 2 + (side > 0 ? 1 : 0);
        const color = colors.files[(key * 5) % colors.files.length] as string;
        const tall = 1.3 + 2.1 * noise(key, 41);
        const front = Math.max(z1, gone - 0.52);
        const [a, b] = [at(side * half, 0, front), at(side * half, 0, z2)];
        const [top1, top2] = [at(side * half, tall, front), at(side * half, tall, z2)];
        const tint = (amount: number) => mix(mix(mix(color, night, amount), start.horizon, 0.5 * haze), finish.horizon, 0.3 * haze ** 2);
        // The side that looks at the camera, and then the one along the street.
        g.fillStyle = tint(0.84);
        g.fillRect(side > 0 ? a.x : -far * 2, top1.y, far * 2 + (side > 0 ? 0 : a.x), a.y - top1.y);
        g.beginPath();
        for (const point of [a, b, top2, top1]) g.lineTo(point.x, point.y);
        g.closePath();
        g.fillStyle = tint(0.62);
        g.fill();
        const levels = Math.floor(tall / 0.17);
        for (let level = 0; level < levels; level++) {
          for (let column = 0; column < 5; column++) {
            const [w1, w2] = [z1 + ((z2 - z1) * (column + 0.24)) / 5, z1 + ((z2 - z1) * (column + 0.74)) / 5];
            if (w1 < gone - 0.5) continue;
            const isOn = noise(key, level, column) < 0.52;
            const [y1, y2] = [0.07 + level * 0.17, 0.17 + level * 0.17];
            g.beginPath();
            for (const point of [at(side * half, y1, w1), at(side * half, y1, w2), at(side * half, y2, w2), at(side * half, y2, w1)]) g.lineTo(point.x, point.y);
            g.closePath();
            g.fillStyle = isOn ? mix(mix(colors.agent, "#ffffff", 0.3 * noise(key, column, level)), tint(0.5), 0.1 + 0.45 * haze) : tint(0.8);
            g.fill();
          }
        }
      }
    }
    const flies = at(Math.sin(p * 5.2 + 0.5) * half * 0.42, 0.36 + 0.1 * Math.sin(p * 8), gone + 0.75 + 0.5 * p);
    drone(g, shot, flies, flies.k * 0.3, Math.cos(p * 5.2) * 0.28);
    g.setTransform(1, 0, 0, 1, 0, 0);
    vignette(g, frame, c, night, 0.85);
  },
});
