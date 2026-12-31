import { clamp, createRng, defineAnimation, easeInOut, easeOut, fade, glow, middle, part, pulse, rounded, shortName, tag, terminal, top, type Shot } from "@atogaki/stage";

/** Names the files being visited, below each one. */
export function names(g: CanvasRenderingContext2D, { visits, scene, out }: Pick<Shot, "visits" | "scene" | "out">): void {
  for (const { file, p } of visits) {
    const alpha = Math.min(part(p, 0.15, 0.4), 1 - part(p, 1.9, 2.6)) * (1 - out);
    if (alpha > 0) tag(g, scene, shortName(file.path), { x: middle(file.view).x, y: file.view.y + file.view.h + 10 }, { size: 24, anchor: "top", alpha });
  }
}

/** A light cone from the agent, with a line that scans the file from top to bottom. */
export const scan = defineAnimation<"read">({
  id: "core/scan",
  handles: "read",
  draw(g, shot) {
    const { colors } = shot.theme;
    for (const { file, p } of shot.visits) {
      const on = Math.min(part(p, 0.25, 0.45), 1 - part(p, 0.95, 1.3));
      if (on <= 0) continue;
      const { x, y, w, h } = file.view;
      const line = y + h * easeInOut(part(p, 0.3, 1));
      const light = g.createLinearGradient(0, shot.agent.y, 0, line);
      light.addColorStop(0, fade(colors.look, 0.55 * on));
      light.addColorStop(1, fade(colors.look, 0.12 * on));
      g.beginPath();
      g.moveTo(shot.agent.x, shot.agent.y);
      g.lineTo(x + w * 1.08, line);
      g.lineTo(x - w * 0.08, line);
      g.closePath();
      g.fillStyle = light;
      g.fill();
      glow(g, { x: x + w / 2, y: line }, w * 0.7, colors.look, 0.7 * on);
      g.fillStyle = fade(colors.look, on);
      g.fillRect(x - w * 0.12, line - 2, w * 1.24, 4);
    }
    names(g, shot);
  },
});

/** Pages lift off the file and fly to the agent. */
export const pages = defineAnimation<"read">({
  id: "core/pages",
  handles: "read",
  draw(g, shot) {
    const { colors } = shot.theme;
    const { rng, agent } = shot;
    for (const { file, p } of shot.visits) {
      for (let sheet = 0; sheet < 5; sheet++) {
        const [side, turn, delay] = [rng.between(-1, 1), rng.between(-0.6, 0.6), 0.22 + sheet * 0.13];
        const k = easeInOut(part(p, delay, delay + 0.55));
        if (k <= 0 || k >= 1) continue;
        const from = middle(file.view);
        const bend = Math.sin(k * Math.PI) * 130 * side;
        const size = 46 * (1 - 0.6 * k);
        g.save();
        g.translate(from.x + (agent.x - from.x) * k + bend, from.y + (agent.y - from.y) * k);
        g.rotate(turn * (1 - k) + side * 0.4);
        g.fillStyle = colors.onPanel;
        rounded(g, { x: -size * 0.4, y: -size * 0.52, w: size * 0.8, h: size * 1.04 }, 3);
        g.fill();
        g.fillStyle = fade(colors.panel, 0.55);
        for (let row = 0; row < 5; row++) g.fillRect(-size * 0.28, -size * 0.36 + row * size * 0.16, size * (0.3 + ((row * 7 + sheet) % 4) * 0.09), size * 0.06);
        g.restore();
      }
      glow(g, middle(file.view), file.view.w, colors.look, 0.6 * pulse(p));
    }
    names(g, shot);
  },
});

/** Brackets snap onto each file, for quick looks at many of them. */
export const lock = defineAnimation<"read">({
  id: "core/lock",
  handles: "read",
  draw(g, shot) {
    const { colors } = shot.theme;
    for (const { file, p } of shot.visits) {
      const on = Math.min(part(p, 0.2, 0.4), 1 - part(p, 1.1, 1.8));
      if (on <= 0) continue;
      const room = 10 + 60 * (1 - easeOut(part(p, 0.2, 0.7)));
      const { x, y, w, h } = file.view;
      const [l, t, r, b, arm] = [x - room, y - room, x + w + room, y + h + room, Math.min(26, w * 0.3)];
      g.beginPath();
      for (const [cx, cy, dx, dy] of [[l, t, 1, 1], [r, t, -1, 1], [l, b, 1, -1], [r, b, -1, -1]] as const) {
        g.moveTo(cx + dx * arm, cy);
        g.lineTo(cx, cy);
        g.lineTo(cx, cy + dy * arm);
      }
      g.lineWidth = 5;
      g.strokeStyle = fade(colors.look, on);
      g.stroke();
      glow(g, middle(file.view), w * 1.1, colors.look, 0.55 * on * (1 - part(p, 0.4, 1)));
    }
    names(g, shot);
  },
});

/** The query as typed, with the number of matches once they are known. */
export function query(g: CanvasRenderingContext2D, { data, p, out, scene, theme }: Shot<"search">): void {
  const { query, hits } = data;
  const found = hits !== null && p > 0.6 ? [{ text: `${hits} ${hits === 1 ? "match" : "matches"}`, color: theme.colors.look }] : [];
  terminal(g, scene, query, part(p, 0, 0.35), { alpha: 1 - out, from: "/", mark: theme.colors.look, lines: found });
}

/** Two beams sweep over everything. */
export const searchlight = defineAnimation<"search">({
  id: "core/searchlight",
  handles: "search",
  draw(g, shot) {
    const { agent, frame, theme, p, out } = shot;
    const on = pulse(clamp(p * 0.9 + 0.05)) * (1 - out);
    for (const side of [-1, 1]) {
      const angle = Math.PI / 2 + side * (1.15 - 2.1 * easeInOut(p));
      const length = frame.width * 0.8;
      const light = g.createRadialGradient(agent.x, agent.y, 0, agent.x, agent.y, length);
      light.addColorStop(0, fade(theme.colors.look, 0.6 * on));
      light.addColorStop(1, fade(theme.colors.look, 0));
      g.beginPath();
      g.moveTo(agent.x, agent.y);
      g.lineTo(agent.x + Math.cos(angle - 0.12) * length, agent.y + Math.sin(angle - 0.12) * length);
      g.lineTo(agent.x + Math.cos(angle + 0.12) * length, agent.y + Math.sin(angle + 0.12) * length);
      g.closePath();
      g.fillStyle = light;
      g.fill();
    }
    query(g, shot);
  },
});

/** Matches ping one after another, wherever they are. */
export const pings = defineAnimation<"search">({
  id: "core/pings",
  handles: "search",
  draw(g, shot) {
    const { scene, theme, p, out, agent } = shot;
    const known = shot.visits.length > 0;
    const rng = createRng(scene.files.length, 5);
    // Without a list of matches, the search passes over everything once.
    const targets = known ? shot.visits.map((visit) => ({ file: visit.file, at: visit.p })) : scene.files.filter((file) => file.born > 0.9).map((file) => ({ file, at: p * 1.6 - rng() * 0.8 }));
    for (const { file, at } of targets) {
      const k = clamp(at);
      if (k <= 0 || k >= 1) continue;
      const point = top(file.view);
      g.beginPath();
      g.moveTo(agent.x, agent.y);
      g.lineTo(point.x, point.y);
      g.lineWidth = 2.5;
      g.strokeStyle = fade(theme.colors.look, 0.7 * pulse(k) * (1 - out));
      g.stroke();
      glow(g, point, file.view.w * 0.8, theme.colors.look, pulse(k) * (known ? 1 : 0.6) * (1 - out));
    }
    query(g, shot);
  },
});
