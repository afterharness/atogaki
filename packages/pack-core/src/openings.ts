import { clamp, defineOpening, easeBack, easeInOut, easeOut, fade, fitText, glow, headline, measure, mix, part, ring, rounded, safeArea, write, type Brush, type OpeningShot, type Point } from "@atogaki/stage";

/** The cold opens of the city: the lights go out, somebody is looked for, or the words themselves come down. */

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

/** The outline of a beam from a lamp through a point, far beyond it. */
function beam(g: Brush, from: Point, to: Point, spread: number): void {
  const long = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const [x, y] = [(to.x - from.x) / long, (to.y - from.y) / long];
  const far = long * 2.4;
  const wide = spread * (far / long);
  g.moveTo(from.x - y * 14, from.y + x * 14);
  g.lineTo(from.x + x * far - y * wide, from.y + y * far + x * wide);
  g.lineTo(from.x + x * far + y * wide, from.y + y * far - x * wide);
  g.lineTo(from.x + y * 14, from.y - x * 14);
  g.closePath();
}

/**
 * Two searchlights hunt over the dark city until they have both found the same
 * place. The words hang in the air, and light up where a beam runs over them.
 */
export const searchlights = defineOpening({
  id: "core/searchlights",
  alone: true,
  draw(g, shot) {
    const { p, at, tone, frame, theme } = shot;
    const { width, height } = frame;
    const found = easeInOut(part(p, 0.1, 0.62));
    const swing = (from: number, side: number): Point => ({
      x: width * from + (at.x - width * from) * found + side * Math.sin(p * 9) * width * 0.05 * (1 - found),
      y: height * 0.36 + (at.y - height * 0.36) * found,
    });
    const spread = Math.min(width, height) * (0.17 + 0.05 * easeBack(part(p, 0.62, 0.8)));
    const lamps: [Point, Point][] = [
      [{ x: width * 0.06, y: height * 1.04 }, swing(0.38, 1)],
      [{ x: width * 0.94, y: height * 1.04 }, swing(0.66, -1)],
    ];
    const picture = shot.picture;
    night(g, shot, 0.86);
    headline(g, shot, { color: mix(theme.start.sky, tone, 0.5), most: 200 });
    for (const [from, to] of lamps) {
      g.save();
      g.beginPath();
      beam(g, from, to, spread);
      g.clip();
      g.drawImage(picture, 0, 0);
      const light = g.createLinearGradient(from.x, from.y, to.x, to.y);
      light.addColorStop(0, fade("#ffffff", 0.75));
      light.addColorStop(1, fade(mix(theme.colors.look, "#ffffff", 0.4), 0.24));
      g.fillStyle = light;
      g.fillRect(0, 0, width, height);
      g.fillStyle = fade(theme.start.sky, 0.3);
      g.fillRect(0, 0, width, height);
      headline(g, shot, { color: "#ffffff", most: 200 });
      g.restore();
    }
    const lock = part(p, 0.62, 0.7);
    if (lock > 0) {
      glow(g, at, spread * 2.4, tone, 1.1 * lock);
      headline(g, shot, { color: "#ffffff", most: 200, alpha: lock });
    }
  },
  affect: ({ p }) => ({ shake: 12 * part(p, 0.6, 0.63) * (1 - part(p, 0.64, 0.85)), lens: { zoom: 1.12 + 0.3 * easeInOut(part(p, 0.55, 1)) } }),
});

/** How far the letters of the skyline reach down, as a share of their size. */
const DEPTH = 0.34;

/**
 * The words come down on the city as buildings of their own, line by line, and
 * the ground jumps under each of them.
 */
export const skyline = defineOpening({
  id: "core/skyline",
  alone: true,
  draw(g, shot) {
    const { p, scene, words, note, frame, theme, tone } = shot;
    const { colors, fonts } = theme;
    const area = safeArea(frame, 70);
    night(g, shot, 0.3);
    const text = fitText(g, scene, words, { w: area.w, h: area.h * 0.6 }, { most: 230, weight: 800, font: fonts.display, leading: 1.3 });
    const top = area.y + (area.h - text.h) * 0.46;
    const count = text.lines.length;
    for (const [index, line] of text.lines.entries()) {
      // The last line lands first, as the others stand on it. All of them are in sight from the start.
      const turn = count - 1 - index;
      const lands = 0.07 + (turn * 0.3) / Math.max(1, count - 1);
      const fall = part(p, lands - 0.16 - turn * 0.1, lands);
      const style = { size: text.size, weight: 800, font: fonts.display, align: "center", line: index } as const;
      const x = area.x + area.w / 2;
      const y = top + (index + 0.5) * text.row - (1 - fall ** 2) * text.size * (0.9 + 0.5 * turn);
      const deep = text.size * DEPTH;
      const color = colors.files[index % colors.files.length] as string;
      for (let down = deep; down > 0; down -= 3) write(g, scene, line, x + down * 0.34, y + down, { ...style, color: mix(mix(color, tone, 0.55), "#000000", 0.45 + (0.3 * down) / deep) });
      write(g, scene, line, x, y, { ...style, color: mix(tone, "#ffffff", 0.78) });
      const dust = part(p, lands, lands + 0.34);
      if (dust > 0 && dust < 1) {
        const w = measure(g, scene, line, { ...style, color });
        g.strokeStyle = fade(colors.onPanel, 0.55 * (1 - dust));
        g.lineWidth = 10 * (1 - dust) + 1;
        g.beginPath();
        g.ellipse(x, y + text.size * 0.55 + deep, (w / 2) * (1 + 0.5 * easeOut(dust)), text.size * 0.2 * (1 + dust), 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
    if (!note) return;
    const size = Math.max(34, Math.min(46, text.size * 0.3));
    const shown = note.slice(0, Math.floor(area.w / (size * 0.65)));
    const wide = measure(g, scene, shown, { size, color: tone }) + size * 1.4;
    g.globalAlpha = clamp(part(p, 0.04, 0.16));
    g.fillStyle = colors.panel;
    const y = top + text.h + text.size * DEPTH + size * 0.9;
    rounded(g, { x: area.x + (area.w - wide) / 2, y, w: wide, h: size * 1.8 }, 8);
    g.fill();
    write(g, scene, shown, area.x + area.w / 2, y + size * 0.93, { size, color: colors.onPanel, align: "center", line: 9 });
  },
  affect({ p }) {
    const thump = (at: number) => part(p, at, at + 0.015) * (1 - part(p, at + 0.02, at + 0.2));
    return { dark: 0.8, shake: 20 * Math.max(thump(0.07), thump(0.37)), lens: { zoom: 1.5 - 0.4 * easeOut(p), turn: -0.05 * (1 - easeOut(p)) } };
  },
});
