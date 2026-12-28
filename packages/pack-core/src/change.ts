import { arc, clamp, codeBeside, defineAnimation, diff, easeBack, easeInOut, easeOut, fade, glow, middle, mix, part, roomySide, shortName, streamed, tag, top, write, type Box, type Brush, type Shot } from "@ekonte/stage";

/** `limiter.ts  +38 −2` */
const summary = (path: string, { added, removed }: { added: number; removed: number }) => `${shortName(path)}  +${added}${removed ? ` −${removed}` : ""}`;

/** The changed lines beside the building, joined to its roof by a line. */
export const callout = defineAnimation<"edit">({
  id: "core/callout",
  handles: "edit",
  needs: ["lines"],
  draw(g, { visits, data, p, out, scene, theme, frame }) {
    const file = visits[0]?.file;
    if (!file) return;
    const way = roomySide(scene, file);
    const show = easeOut(part(p, 0.02, 0.16));
    const longest = Math.max(24, ...data.lines.map((line) => line.text.length));
    const size = clamp((frame.width * 0.42) / ((longest + 4) * 0.6), 22, 32);
    const wide = (longest + 4) * size * 0.6;
    const roof = top(file.view);
    const at = { x: way > 0 ? file.view.x + file.view.w + 70 : file.view.x - 70 - wide, y: roof.y - 60 - 40 * (1 - show) };
    if (show <= 0) return;
    const box = diff(g, scene, data.lines, at, part(p, 0.14, 0.84), { size, alpha: show * (1 - out), title: summary(file.path, data) });
    const edge = { x: way > 0 ? box.x : box.x + box.w, y: clamp(roof.y, box.y + 20, box.y + box.h - 20) };
    g.beginPath();
    g.moveTo(roof.x, roof.y);
    g.lineTo(edge.x, edge.y);
    g.lineWidth = 3;
    g.strokeStyle = fade(theme.colors.agent, 0.9 * show * (1 - out));
    g.stroke();
    glow(g, roof, file.view.w, theme.colors.good, 0.6 * (1 - out));
  },
});

/** Line after line streams out beside the agent, then flies into the building. */
export const pour = defineAnimation<"edit">({
  id: "core/pour",
  handles: "edit",
  needs: ["lines"],
  draw(g, { visits, data, p, out, scene, theme, agent, rng, frame }) {
    const file = visits[0]?.file;
    if (!file) return;
    const { colors } = theme;
    const roof = top(file.view);
    const way = roomySide(scene, file);
    const lines = data.lines.filter((line) => line.op !== " " && line.text.trim());
    for (const [index, line] of lines.entries()) {
      // Each line is written while the one before it is on its way.
      const begin = 0.04 + (index / lines.length) * 0.62;
      const typing = 0.62 / lines.length;
      const k = part(p, begin, begin + typing + 0.28);
      const written = part(p, begin, begin + typing);
      const bend = rng.between(40, 130);
      if (k <= 0 || k >= 1) continue;
      const gone = line.op === "-";
      const start = { x: agent.x + way * (260 + bend), y: agent.y - 160 + index * 46 };
      const hold = easeInOut(part(p, begin + typing, begin + typing + 0.28));
      const point = arc(gone ? roof : start, gone ? { x: roof.x - way * 420, y: roof.y + 260 } : roof, gone ? k : hold, gone ? 0.5 : 0.1);
      const size = 30 * (gone ? 1 - 0.2 * k : 1 - 0.55 * hold);
      g.save();
      g.globalAlpha = Math.min(part(k, 0, 0.12), gone ? 1 - k : 1 - part(k, 0.9, 1));
      g.translate(clamp(point.x, 60, frame.width - 60), point.y);
      if (gone) g.rotate(way * -k * 0.9);
      const text = line.text.trim().slice(0, 40);
      const width = text.length * size * 0.6 + size;
      const left = way > 0 && !gone ? Math.min(-width * 0.3, frame.width - 60 - point.x - width) : Math.max(-width * 0.7, 60 - point.x);
      g.fillStyle = fade(colors.panel, 0.9);
      g.fillRect(left, -size * 0.8, width, size * 1.6);
      write(g, scene, gone ? text : streamed(text, written), left + size / 2, 0, { size, color: gone ? colors.bad : colors.good, scenery: true });
      g.restore();
    }
    glow(g, roof, file.view.w * 1.1, colors.good, 0.8 * part(p, 0.4, 0.7) * (1 - out));
    tag(g, scene, summary(file.path, data), { x: roof.x, y: file.view.y + file.view.h + 10 }, { size: 24, anchor: "top", alpha: part(p, 0.05, 0.2) * (1 - out) });
  },
});

function sparks(g: Brush, box: Box, k: number, color: string, count: number, rng: Shot["rng"]): void {
  for (let index = 0; index < count; index++) {
    const [angle, speed, begin] = [rng.between(-Math.PI, 0), rng.between(60, 240), rng()];
    const life = (k * 3 + begin) % 1;
    g.fillStyle = fade(color, 1 - life);
    g.fillRect(box.x + box.w / 2 + Math.cos(angle) * speed * life, box.y + 14 + Math.sin(angle) * speed * life * 0.7 + 260 * life * life, 6, 6);
  }
}

/** The building is printed: a bright ring rides its top edge, throwing sparks. */
export const print = defineAnimation<"edit">({
  id: "core/print",
  handles: "edit",
  draw(g, shot) {
    const { visits, data, p, out, scene, theme, agent, rng } = shot;
    const file = visits[0]?.file;
    if (!file) return;
    const { view } = file;
    const on = Math.min(part(p, 0.1, 0.25), 1 - out);
    const roof = top(view);
    const deep = view.w / 4;
    const turn = p * 9;
    g.beginPath();
    g.moveTo(agent.x, agent.y);
    g.lineTo(roof.x + Math.cos(turn) * view.w * 0.5, roof.y + deep + Math.sin(turn) * deep);
    g.lineWidth = 6;
    g.strokeStyle = fade(theme.colors.agent, on);
    g.stroke();
    g.beginPath();
    g.ellipse(roof.x, roof.y + deep, view.w * 0.66, view.w * 0.33, 0, 0, Math.PI * 2);
    g.lineWidth = 5;
    g.strokeStyle = fade(theme.colors.good, on);
    g.stroke();
    if (out === 0) sparks(g, view, p, mix(theme.colors.agent, "#ffffff", 0.4), 26, rng);
    glow(g, { x: roof.x, y: roof.y + deep }, view.w, theme.colors.agent, on);
    tag(g, scene, summary(file.path, data), { x: roof.x, y: view.y + view.h + 10 }, { size: 24, anchor: "top", alpha: on });
    codeBeside(g, shot);
  },
});

/** Floors drop out of the sky one by one and lock into place. */
export const stack = defineAnimation<"edit">({
  id: "core/stack",
  handles: "edit",
  draw(g, shot) {
    const { visits, data, p, out, scene, theme } = shot;
    const file = visits[0]?.file;
    if (!file) return;
    const { view } = file;
    const roof = top(view);
    const [half, quarter] = [view.w / 2, view.w / 4];
    const floors = clamp(Math.round(Math.sqrt(data.added)), 2, 7);
    for (let index = 0; index < floors; index++) {
      const begin = 0.08 + (index / floors) * 0.6;
      const k = part(p, begin, begin + 0.28);
      if (k <= 0 || k >= 1) continue;
      const y = roof.y + quarter - (1 - k * k) * 460;
      g.globalAlpha = part(k, 0, 0.25);
      g.beginPath();
      g.moveTo(roof.x - half, y);
      g.lineTo(roof.x, y - quarter);
      g.lineTo(roof.x + half, y);
      g.lineTo(roof.x + half, y + 20);
      g.lineTo(roof.x, y + quarter + 20);
      g.lineTo(roof.x - half, y + 20);
      g.closePath();
      g.fillStyle = theme.colors.good;
      g.fill();
      g.beginPath();
      g.moveTo(roof.x - half, y);
      g.lineTo(roof.x, y + quarter);
      g.lineTo(roof.x + half, y);
      g.lineTo(roof.x, y - quarter);
      g.closePath();
      g.fillStyle = mix(theme.colors.good, "#ffffff", 0.45);
      g.fill();
    }
    g.globalAlpha = 1;
    tag(g, scene, summary(file.path, data), { x: roof.x, y: view.y + view.h + 10 }, { size: 24, anchor: "top", alpha: part(p, 0.05, 0.2) * (1 - out) });
    codeBeside(g, shot);
  },
  affect: ({ p, out }) => ({ shake: out ? 0 : 3 * part(p, 0.3, 0.4) }),
});

/** The turning point: everything goes dark except the change. */
export const breakthrough = defineAnimation<"edit">({
  id: "core/breakthrough",
  handles: "edit",
  spotlight: true,
  needs: ["lines"],
  draw(g, { visits, data, p, out, scene, theme, frame }) {
    const file = visits[0]?.file;
    if (!file) return;
    const show = easeBack(part(p, 0.05, 0.22));
    g.fillStyle = fade(theme.colors.panel, 0.5 * part(p, 0, 0.15) * (1 - out));
    g.fillRect(0, 0, frame.width, frame.height);
    glow(g, middle(file.view), Math.max(file.view.w, file.view.h) * 1.4, theme.colors.agent, 0.9 * (1 - out));
    if (show <= 0) return;
    const lines = data.lines.slice(0, 6);
    const longest = Math.max(20, ...lines.map((line) => line.text.length));
    const size = clamp((frame.width * 0.62) / ((longest + 4) * 0.6), 26, 48);
    const wide = (longest + 4) * size * 0.6;
    const way = roomySide(scene, file);
    const x = way > 0 ? frame.width - 70 - wide : 70;
    diff(g, scene, lines, { x, y: frame.height * 0.5 - (lines.length * size) / 1.5 + 60 * (1 - show) }, part(p, 0.16, 0.8), { size, alpha: clamp(show) * (1 - out), title: summary(file.path, data) });
  },
  affect: ({ p, out }) => ({ dark: 0.35 * part(p, 0, 0.2) * (1 - out) }),
});
