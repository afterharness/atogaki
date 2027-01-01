import { arc, clamp, contrast, defineAnimation, easeBack, easeInOut, easeOut, fade, glow, glyph, keepInside, measure, mix, part, pulse, ring, roomySide, rounded, safeBottom, shortName, top, typeOnly, wrap, write, type Brush, type FileState, type Point, type Scene, type Shot, type Theme } from "@atogaki/stage";

/**
 * Animations for abstract mode, where text is not something to read but the
 * light that the city is made of. They show only what is true of the session
 * and safe to tell: how much changed, in what kind of file, and how it went.
 */

/** The theme's colors that stand out from a dark panel. */
const bright = ({ colors }: Theme): string[] => [colors.agent, colors.look, colors.onPanel, ...colors.files].filter((color) => contrast(colors.panel, color) >= 4.5);

const between = (a: Point, b: Point, k: number): Point => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** A later prompt: a ribbon of signs that comes down out of the sky into the agent. */
function ribbon(g: Brush, { data, p, out, agent, frame, theme }: Shot<"prompt">): void {
  const colors = bright(theme);
  const count = Math.min(64, data.text.length);
  const from = { x: frame.width / 2 + (agent.x > frame.width / 2 ? -1 : 1) * frame.width * 0.32, y: -50 };
  for (let index = 0; index < count; index++) {
    const begin = (index / count) * 0.55;
    const k = easeInOut(part(p + out * 0.1, begin, begin + 0.42));
    if (k <= 0 || k >= 1) continue;
    const at = arc(from, agent, k, -0.22);
    const wave = Math.sin(k * 9 + index * 0.35) * 26 * (1 - k);
    const color = colors[(index >> 3) % colors.length] as string;
    const spot = { x: at.x + wave, y: at.y + wave * 0.5 };
    if (index % 6 === 0) glow(g, spot, 70, color, 0.7);
    glyph(g, spot, 34 * (1 - 0.5 * k), index * 7 + 3, mix(color, "#ffffff", 0.3));
  }
  glow(g, agent, 230, theme.colors.agent, part(p, 0.35, 0.8) * (1 - out));
  const done = part(p + out * 0.3, 0.8, 1.25);
  ring(g, agent, 40 + 220 * easeOut(done), 9 * (1 - done) * (done > 0 ? 1 : 0), fade(theme.colors.agent, 1 - done));
}

/**
 * The prompt as light: lines of writing come loose, wind up into a galaxy,
 * and fall into the agent, which wakes up. Later prompts are a ribbon instead.
 */
export const awaken = defineAnimation<"prompt">({
  id: "core/awaken",
  handles: "prompt",
  abstract: true,
  draw(g, shot) {
    const { data, p, out, age, scene, theme, frame, agent, rng } = shot;
    if (scene.t - age >= 0.01) return ribbon(g, shot);
    const colors = bright(theme);
    const wide = frame.width > frame.height;
    const size = wide ? 74 : 54;
    const cell = size * 0.62;
    const lines = wrap(data.text, wide ? 30 : 22);
    const center = { x: frame.width / 2, y: frame.height * 0.47 };
    const leave = easeInOut(out);
    g.fillStyle = fade(theme.colors.panel, 0.6 * (1 - out));
    g.fillRect(0, 0, frame.width, frame.height);
    const heart = between(center, agent, leave);
    const wound = easeInOut(part(p, 0.3, 0.85));
    glow(g, heart, 200 + 360 * wound * (1 - 0.6 * leave), theme.colors.agent, 0.2 + 0.7 * wound);
    /** A place in one of the two arms of the galaxy, from its middle at 0 to its rim at 1. */
    const orbit = (spread: number, arm: number, stray: number) => {
      const angle = arm * Math.PI + spread * 4.4 + stray + age * 1.5 + leave * 3;
      const reach = (wide ? 780 : 500) * spread * (1 - leave);
      return { x: heart.x + Math.cos(angle) * reach, y: heart.y + Math.sin(angle) * reach * 0.4, near: 0.8 + 0.4 * Math.sin(angle) };
    };
    const dust = wide ? 260 : 190;
    for (let index = 0; index < dust; index++) {
      const [spread, stray, lag, big] = [Math.sqrt(rng()), rng.between(-0.5, 0.5), rng(), rng()];
      const born = easeOut(part(p, 0.2 + 0.4 * (1 - spread) + lag * 0.1, 0.5 + 0.4 * (1 - spread) + lag * 0.1));
      if (born <= 0) continue;
      const at = orbit(spread * (0.3 + 0.7 * born), index % 2, stray);
      const color = mix(colors[index % colors.length] as string, theme.colors.agent, 0.65 * (1 - spread));
      glyph(g, at, (12 + 18 * big) * at.near * (1 - 0.5 * leave), index * 7 + Math.floor(scene.t * 3 + lag * 5), fade(color, born * (0.35 + 0.5 * big) * (1 - part(leave, 0.7, 1))));
    }
    const total = data.text.length;
    let before = 0;
    let word = 0;
    for (const [row, line] of lines.entries()) {
      for (const [index, char] of [...line].entries()) {
        const [spread, stray, lag] = [rng.between(0.12, 1), rng.between(-0.35, 0.35), rng()];
        const place = (before + index) / total;
        if (char === " ") {
          word++;
          continue;
        }
        // Half of it is there from the first frame, which is the cover of the film.
        const born = easeOut(part(p, 0.4 * place - 0.2, 0.4 * place - 0.1));
        if (born <= 0) continue;
        const color = colors[(word * 5 + row) % colors.length] as string;
        const written = { x: center.x + (index - line.length / 2 + 0.5) * cell, y: center.y + (row - (lines.length - 1) / 2) * size * 1.4 };
        const loose = easeInOut(part(p, 0.26 + lag * 0.2, 0.6 + lag * 0.2));
        const flung = orbit(spread, index % 2, stray);
        const at = between(written, flung, loose);
        const scale = (1 + (flung.near - 1) * loose) * (1 - 0.6 * leave) * (1.6 - 0.6 * born);
        const flips = Math.floor(scene.t * 6 + lag * 9) * (lag < 0.25 || (loose > 0 && loose < 1) ? 1 : 0);
        if (loose > 0.05) glow(g, at, size * 1.5, color, 0.5 * loose * (1 - leave));
        glyph(g, at, size * scale, row * 401 + index * 17 + flips * 5, fade(mix(color, "#ffffff", 0.3 + 0.7 * (1 - born)), born * (1 - part(leave, 0.75, 1))));
      }
      before += line.length + 1;
      word++;
    }
    const caught = part(leave, 0.55, 1);
    glow(g, agent, 380, theme.colors.agent, pulse(caught) * 1.2);
    ring(g, agent, 60 + 520 * easeOut(caught), 12 * pulse(caught), fade(theme.colors.agent, 1 - caught));
  },
});

/** Keeps what is drawn next behind the buildings that are nearer to the viewer than this one. */
function behindOthers(g: Brush, scene: Scene, { place, view }: FileState): void {
  for (const other of scene.files) {
    const box = other.view;
    if (other.place.y <= place.y || other.born <= 0 || box.x > view.x + view.w * 3 || box.x + box.w < view.x - view.w * 2) continue;
    const slope = box.w / 4;
    g.beginPath();
    g.rect(0, 0, scene.frame.width, scene.frame.height);
    g.moveTo(box.x + box.w / 2, box.y);
    for (const [x, y] of [[box.w, slope], [box.w, box.h - slope], [box.w / 2, box.h], [0, box.h - slope], [0, slope]] as const) g.lineTo(box.x + x, box.y + y);
    g.closePath();
    g.clip("evenodd");
  }
}

/** `+64 −2` in large figures that count up, on a plate with the type of the file. */
function count(g: Brush, { data, scene, theme, frame, p, out }: Shot<"edit">, file: FileState): void {
  const { colors } = theme;
  const show = easeBack(part(p, 0.02, 0.16));
  if (show <= 0) return;
  const k = easeInOut(part(p, 0.08, 0.8));
  const size = frame.width > frame.height ? 62 : 54;
  const small = 28;
  const [more, less] = [data.added, data.removed].map((lines) => lines.toLocaleString("en-US")) as [string, string];
  const now = (lines: number) => Math.ceil(lines * k).toLocaleString("en-US");
  const style = { size, weight: 800, color: colors.good } as const;
  const [first, second] = [data.added || !data.removed ? measure(g, scene, `+${more}`, style) : 0, data.removed ? measure(g, scene, `−${less}`, style) : 0];
  const gap = first && second ? size * 0.5 : 0;
  const name = typeOnly(shortName(file.path));
  const w = Math.max(first + gap + second, measure(g, scene, name, { size: small, color: colors.onPanel })) + 56;
  const h = size * 1.25 + small * 1.5 + 22;
  const side = roomySide(scene, file);
  const beside = { x: side > 0 ? file.view.x + file.view.w * 1.75 : file.view.x - file.view.w * 0.75 - w, y: file.view.y + Math.min(file.view.h * 0.3, 160) - h / 2 };
  const box = keepInside(scene, { ...(frame.width > frame.height ? beside : { x: file.view.x + (file.view.w - w) / 2, y: safeBottom(frame, 60) - 130 - h }), w, h });
  g.save();
  g.globalAlpha *= clamp(show) * (1 - out);
  g.translate(box.x + w / 2, box.y + h / 2);
  g.scale(0.7 + 0.3 * show, 0.7 + 0.3 * show);
  g.translate(-w / 2, -h / 2);
  g.fillStyle = fade(colors.panel, 0.92);
  rounded(g, { x: 0, y: 0, w, h }, 12);
  g.fill();
  g.fillStyle = colors.good;
  g.fillRect(0, h - 6, w * k, 6);
  write(g, scene, name, 28, 16 + small * 0.65, { size: small, color: colors.mutedOnPanel });
  const base = 14 + small * 1.5 + size * 0.6;
  if (first) write(g, scene, `+${now(data.added)}`, 28, base, style);
  if (second) write(g, scene, `−${now(data.removed)}`, 28 + first + gap, base, { ...style, color: colors.bad });
  g.restore();
}

/**
 * The change as light: a whirl of signs comes down on the building, which
 * grows out of them, and lights up its walls. Removed lines break off and fall.
 */
export const raise = defineAnimation<"edit">({
  id: "core/raise",
  handles: "edit",
  abstract: true,
  draw(g, shot) {
    const { visits, data, p, out, theme, rng, scene } = shot;
    const file = visits[0]?.file;
    if (!file) return;
    const { colors } = theme;
    const { view } = file;
    const half = view.w / 2;
    const roof = { x: top(view).x, y: view.y + half / 2 };
    const deep = Math.max(20, view.h - half);
    // Light on a bright sky does not show, so the signs get darker as the day goes on.
    const ink = 0.6 * part(scene.light, 0.45, 0.9);
    const palette = [colors.good, mix(colors.good, "#ffffff", 0.35), colors.agent, mix(colors.good, "#ffffff", 0.7)].map((color) => mix(color, colors.panel, ink));
    const on = Math.min(part(p, 0, 0.12), 1 - out);
    glow(g, roof, view.w * 1.7, colors.good, 0.75 * on);

    g.save();
    behindOthers(g, scene, file);

    // Fresh signs on both walls, brightest at the top, where the newest floor is.
    const line = view.w * 0.17;
    const rows = Math.min(Math.floor(deep / line), clamp(Math.round(Math.sqrt(data.added) * 1.3), data.added ? 2 : 0, 14));
    for (const face of [-1, 1]) {
      g.save();
      g.transform(1, face < 0 ? 0.5 : -0.5, 0, 1, roof.x + (face < 0 ? -half : 0), roof.y + (face < 0 ? 0 : half / 2));
      for (let row = 0; row < rows; row++) {
        const lit = part(p, 0.18 + 0.5 * (1 - row / rows), 0.3 + 0.5 * (1 - row / rows)) * (1 - out) * (1 - 0.6 * (row / rows));
        for (let column = 0; column < 4; column++) {
          const key = row * 11 + column * 3 + (face + 1) * 50 + Math.floor(scene.t * 4 + column * 0.7 + row * 0.3);
          if (lit > 0) glyph(g, { x: half * ((column + 0.5) / 4), y: line * (row + 0.65) }, line * 0.95, key, fade(mix(colors.good, "#ffffff", 0.55), lit));
        }
      }
      g.restore();
    }

    g.restore();

    // A funnel over the roof, where no other building can hide it. It turns faster the narrower it gets.
    const high = Math.min(view.w * 3.1, roof.y - scene.inset - 20);
    const many = Math.round(clamp(12 * Math.sqrt(data.added), data.added ? 34 : 0, 150));
    const beam = g.createLinearGradient(0, roof.y - high, 0, roof.y);
    beam.addColorStop(0, fade(colors.good, 0));
    beam.addColorStop(1, fade(colors.good, 0.5 * on * (many ? 1 : 0)));
    g.beginPath();
    g.moveTo(roof.x - half * 1.5, roof.y - high);
    g.lineTo(roof.x + half * 1.5, roof.y - high);
    g.lineTo(roof.x + half * 0.8, roof.y);
    g.lineTo(roof.x - half * 0.8, roof.y);
    g.fillStyle = beam;
    g.fill();
    for (let index = 0; index < many; index++) {
      const [turn, wide, lift] = [rng.between(0, Math.PI * 2), rng.between(0.8, 1.15), rng.between(0.75, 1)];
      const begin = -0.12 + 0.68 * (index / many);
      const k = part(p + out * 0.12, begin, begin + 0.34);
      if (k <= 0 || k >= 1) continue;
      const spot = (at: number) => {
        const fall = at ** 1.25;
        const angle = turn + 7.5 * at ** 1.6;
        const reach = half * wide * (0.45 + 2.5 * (1 - fall) ** 1.3);
        return { x: roof.x + Math.cos(angle) * reach, y: roof.y - high * lift * (1 - fall) + Math.sin(angle) * reach * 0.42, near: 1 + 0.3 * Math.sin(angle) };
      };
      const color = palette[index % palette.length] as string;
      const size = view.w * 0.3;
      const shown = Math.min(1, k * 5) * (1 - part(k, 0.93, 1));
      if (index % 4 === 0) glow(g, spot(k), size * 1.9, color, 0.6 * shown);
      for (const [lag, strength] of [[0.06, 0.2], [0.03, 0.45], [0, 1]] as const) {
        const at = spot(Math.max(0, k - lag));
        glyph(g, at, size * at.near * (1 - lag * 4), index * 13 + Math.floor(k * 5), fade(color, strength * shown));
      }
    }

    const shards = data.removed ? Math.min(34, 6 + Math.round(3 * Math.sqrt(data.removed))) : 0;
    for (let index = 0; index < shards; index++) {
      const [side, lift, spin, begin] = [rng.between(-1, 1), rng.between(80, 320), rng.between(-7, 7), rng.between(0.02, 0.3)];
      const k = part(p, begin, begin + 0.45);
      if (k <= 0 || k >= 1) continue;
      g.save();
      g.translate(roof.x + side * (half + 260 * k), roof.y - lift * k + 780 * k * k);
      g.rotate(spin * k);
      glyph(g, { x: 0, y: 0 }, view.w * 0.27, index * 19, fade(colors.bad, 1 - part(k, 0.7, 1)));
      g.restore();
    }

    const done = part(p + out * 0.35, 0.8, 1.2);
    if (done > 0) {
      g.beginPath();
      g.ellipse(roof.x, roof.y, half + view.w * 2.2 * easeOut(done), (half + view.w * 2.2 * easeOut(done)) / 2, 0, 0, Math.PI * 2);
      g.lineWidth = 9 * (1 - done);
      g.strokeStyle = fade(colors.good, 1 - done);
      if (done < 1) g.stroke();
    }
    count(g, shot, file);
  },
  affect: ({ p, out }) => ({ dark: 0.3 * part(p, 0, 0.15) * (1 - out) }),
});

/**
 * The turning point: the lights go out, and all of the writing in the frame
 * rushes into the crack in the broken building, which closes with a flash.
 */
export const mend = defineAnimation<"edit">({
  id: "core/mend",
  handles: "edit",
  spotlight: true,
  abstract: true,
  draw(g, shot) {
    const { visits, p, out, theme, rng, scene, frame } = shot;
    const file = visits[0]?.file;
    if (!file) return;
    const { colors } = theme;
    const { view } = file;
    const half = view.w / 2;
    const palette = bright(theme);
    const alpha = 1 - out;
    const healed = part(p, 0.24, 0.6);
    const flash = part(p, 0.58, 0.63) * (1 - part(p, 0.63, 0.95));
    g.fillStyle = fade(colors.panel, 0.62 * part(p, 0, 0.14) * (1 - 0.7 * part(p, 0.6, 0.75)) * alpha);
    g.fillRect(0, 0, frame.width, frame.height);

    // The crack runs down the front edge, from the roof to the ground.
    const from = { x: view.x + half, y: view.y + half * 0.5 };
    const deep = view.h - half * 0.5;
    const steps = 9;
    const crack = Array.from({ length: steps + 1 }, (_, index) => ({ x: from.x + (index === 0 || index === steps ? 0 : rng.between(0.02, 0.3) * (index % 2 ? 1 : -1)) * half, y: from.y + (deep * (index + (index === 0 || index === steps ? 0 : rng.between(-0.42, 0.42)))) / steps }));
    const heart = crack[Math.round(steps / 2)] as Point;
    glow(g, heart, view.w * 2.6, mix(colors.bad, colors.agent, part(p, 0.3, 0.6)), (0.5 + 0.5 * healed) * part(p, 0, 0.1) * alpha);
    const trace = (k: number) => {
      const reach = clamp(k) * steps;
      g.beginPath();
      g.moveTo(crack[0]!.x, crack[0]!.y);
      for (let index = 1; index <= Math.ceil(reach); index++) {
        const [a, b] = [crack[index - 1] as Point, crack[index] as Point];
        const at = between(a, b, Math.min(1, reach - index + 1));
        g.lineTo(at.x, at.y);
      }
    };
    g.save();
    behindOthers(g, scene, file);
    g.lineJoin = "round";
    g.lineCap = "round";
    const open = part(p, 0.02, 0.12) * (1 - part(p, 0.6, 0.66));
    for (const [width, color] of [[view.w * 0.13, fade(colors.bad, 0.6 * open)], [view.w * 0.05, fade("#05060d", open)]] as const) {
      trace(part(p, 0, 0.12));
      g.lineWidth = width;
      g.strokeStyle = color;
      g.stroke();
    }
    if (healed > 0) {
      const lit = 1 - part(p, 0.68, 0.92);
      for (const [width, color] of [[view.w * 0.2, fade(colors.agent, 0.4 * lit)], [view.w * 0.055, fade(mix(colors.agent, "#ffffff", 0.6), lit)]] as const) {
        trace(healed);
        g.lineWidth = width;
        g.strokeStyle = color;
        g.stroke();
      }
    }
    g.restore();

    // Writing from everywhere heads for the part of the crack that is closing.
    for (let index = 0; index < 150; index++) {
      const [turn, far, lag] = [rng.between(0, Math.PI * 2), rng.between(0.5, 1), rng()];
      const begin = 0.02 + 0.36 * lag;
      const k = part(p, begin, begin + 0.24);
      if (k <= 0 || k >= 1) continue;
      const goal = crack[Math.round(clamp(part(begin + 0.24, 0.24, 0.6)) * steps)] as Point;
      const spot = (at: number) => {
        const pull = 1 - at ** 2.2;
        const angle = turn + 1.6 * at ** 2;
        return { x: goal.x + Math.cos(angle) * frame.width * 0.55 * far * pull, y: goal.y + Math.sin(angle) * frame.width * 0.34 * far * pull };
      };
      const color = palette[index % palette.length] as string;
      const size = 40 - 18 * k;
      for (const [behind, strength] of [[0.05, 0.3], [0, 1]] as const) glyph(g, spot(Math.max(0, k - behind)), size, index * 23 + Math.floor(k * 5), fade(color, strength * Math.min(1, k * 4)));
      if (index % 5 === 0) glow(g, spot(k), 60, color, 0.5 * k);
    }

    // It holds: the light goes out over the whole city, and signs shower down.
    const wave = part(p + out * 0.3, 0.6, 1.15);
    if (wave > 0 && wave < 1) {
      for (const lag of [0, 0.12]) {
        const size = Math.max(0, easeOut(wave) - lag) * frame.width * 0.8;
        g.beginPath();
        g.ellipse(from.x, from.y + deep * 0.6, size, size / 2, 0, 0, Math.PI * 2);
        g.lineWidth = 16 * (1 - wave) + 1;
        g.strokeStyle = fade(lag ? colors.good : colors.agent, 1 - wave);
        g.stroke();
      }
    }
    for (let index = 0; index < 70; index++) {
      const [angle, speed, begin] = [rng.between(-Math.PI * 0.95, -Math.PI * 0.05), rng.between(260, 820), rng.between(0.58, 0.68)];
      const k = part(p + out * 0.2, begin, begin + 0.42);
      if (k <= 0 || k >= 1) continue;
      const at = { x: heart.x + Math.cos(angle) * speed * easeOut(k), y: heart.y + Math.sin(angle) * speed * easeOut(k) + 420 * k * k };
      glyph(g, at, 32 * (1 - 0.4 * k), index * 29 + Math.floor(k * 7), fade(index % 3 ? colors.good : colors.agent, (1 - k) * alpha));
    }
    glow(g, heart, frame.width * 0.5, "#ffffff", flash * alpha);
    count(g, shot, file);
  },
  affect: ({ p, out }) => ({ dark: 0.45 * part(p, 0, 0.12) * (1 - part(p, 0.6, 0.8)) * (1 - out), shake: 14 * part(p, 0.58, 0.6) * (1 - part(p, 0.62, 0.85)) }),
});

/** The work so far as one seal: every changed file sends its light, and a ring of signs closes around it. */
export const seal = defineAnimation<"commit">({
  id: "core/seal",
  handles: "commit",
  abstract: true,
  draw(g, { p, out, scene, theme, frame, agent, rng }) {
    const { colors } = theme;
    const wide = frame.width > frame.height;
    const home = { x: frame.width / 2, y: frame.height * 0.42 };
    const leave = easeInOut(out);
    const at = between(home, agent, leave);
    const files = scene.files.filter((file) => file.touch === "edit");
    for (const [index, file] of files.entries()) {
      const color = mix(colors.files[file.group % colors.files.length] as string, "#ffffff", 0.2);
      const begin = 0.16 * (index / files.length);
      for (let bit = 0; bit < 6; bit++) {
        const lift = rng.between(0.1, 0.4) * (index % 2 ? 1 : -1);
        const k = easeInOut(part(p, begin + bit * 0.022, begin + bit * 0.022 + 0.26));
        if (k <= 0 || k >= 1) continue;
        const spot = arc(top(file.view), home, k, lift);
        if (bit % 3 === 0) glow(g, spot, 60, color, 0.8);
        glyph(g, spot, 34, index * 31 + bit * 7, color);
      }
    }
    const land = part(p, 0.26, 0.46);
    if (land <= 0) return;
    const size = (wide ? 190 : 160) * (1 + 0.9 * (1 - easeOut(land))) * (1 - 0.85 * leave);
    const alpha = easeOut(land) * (1 - part(leave, 0.6, 1));
    g.save();
    g.translate(at.x, at.y);
    g.globalAlpha *= alpha;
    g.fillStyle = fade(colors.panel, 0.9);
    g.beginPath();
    g.arc(0, 0, size, 0, Math.PI * 2);
    g.fill();
    ring(g, { x: 0, y: 0 }, size, 9, colors.agent);
    ring(g, { x: 0, y: 0 }, size * 0.66, 3, fade(colors.agent, 0.7));
    const signs = 26;
    for (let index = 0; index < signs; index++) {
      if (index / signs > part(p, 0.3, 0.62)) break;
      const angle = (index / signs) * Math.PI * 2 - Math.PI / 2 + scene.t * 0.7;
      g.save();
      g.translate(Math.cos(angle) * size * 0.83, Math.sin(angle) * size * 0.83);
      g.rotate(angle + Math.PI / 2);
      glyph(g, { x: 0, y: 0 }, size * 0.19, index * 37, mix(colors.agent, "#ffffff", 0.35));
      g.restore();
    }
    const tick = easeOut(part(p, 0.44, 0.62));
    if (tick > 0) {
      const [a, b, c] = [{ x: -0.3, y: 0.02 }, { x: -0.07, y: 0.24 }, { x: 0.34, y: -0.24 }].map(({ x, y }) => ({ x: x * size, y: y * size })) as [Point, Point, Point];
      g.beginPath();
      g.moveTo(a.x, a.y);
      const first = between(a, b, Math.min(1, tick * 2.6));
      g.lineTo(first.x, first.y);
      if (tick > 0.385) {
        const second = between(b, c, (tick - 0.385) / 0.615);
        g.lineTo(second.x, second.y);
      }
      g.lineWidth = size * 0.12;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.strokeStyle = colors.good;
      g.stroke();
    }
    g.restore();
    const wave = part(p, 0.42, 0.9);
    ring(g, at, size + 420 * easeOut(wave), 12 * (wave > 0 ? 1 - wave : 0), fade(colors.agent, 1 - wave));
    glow(g, at, size * 2.4, colors.agent, 0.9 * part(p, 0.38, 0.44) * (1 - part(p, 0.44, 1)) + 0.2 * alpha);
  },
  affect: ({ p }) => ({ shake: 9 * part(p, 0.42, 0.44) * (1 - part(p, 0.46, 0.7)) }),
});
