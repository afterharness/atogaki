import { arc, besideFile, clamp, codeBeside, defineAnimation, diff, easeBack, easeInOut, easeOut, fade, glow, lineWeight, middle, mix, panel, part, roomySide, scrolled, shortName, tag, top, type Box, type Brush, type Shot } from "@atogaki/stage";

/** `limiter.ts  +38 −2` */
const summary = (path: string, { added, removed }: { added: number; removed: number }) => `${shortName(path)}  +${added}${removed ? ` −${removed}` : ""}`;

/** The changed lines beside the building, joined to its roof by a line. */
export const callout = defineAnimation<"edit">({
  id: "core/callout",
  handles: "edit",
  abstract: false,
  needs: ["lines"],
  draw(g, { visits, data, p, out, scene, theme, frame }) {
    const file = visits[0]?.file;
    if (!file) return;
    const show = easeOut(part(p, 0.02, 0.16));
    const roof = top(file.view);
    if (show <= 0) return;
    const title = summary(file.path, data);
    const place = besideFile(scene, file, panel(scene, data.lines, { title }), 70);
    const box = diff(g, scene, data.lines, { x: place.x, y: place.y - 40 * (1 - show) }, part(p, 0.14, 0.84), { alpha: show * (1 - out), title });
    const edge = frame.width <= frame.height ? { x: roof.x, y: box.y } : { x: roof.x < box.x + box.w / 2 ? box.x : box.x + box.w, y: clamp(roof.y, box.y + 20, box.y + box.h - 20) };
    g.beginPath();
    g.moveTo(roof.x, roof.y);
    g.lineTo(edge.x, edge.y);
    g.lineWidth = 3;
    g.strokeStyle = fade(theme.colors.agent, 0.9 * show * (1 - out));
    g.stroke();
    glow(g, roof, file.view.w, theme.colors.good, 0.6 * (1 - out));
  },
});

/** The code streams in on a panel, and every finished line flies into the building as a streak of light. */
export const pour = defineAnimation<"edit">({
  id: "core/pour",
  handles: "edit",
  abstract: false,
  needs: ["lines"],
  draw(g, { visits, data, p, out, scene, theme, rng }) {
    const file = visits[0]?.file;
    const show = part(p, 0, 0.12);
    if (!file || show <= 0) return;
    const { colors } = theme;
    const roof = top(file.view);
    const title = summary(file.path, data);
    const fit = panel(scene, data.lines, { title });
    const typed = part(p, 0.1, 0.8);
    const box = diff(g, scene, data.lines, besideFile(scene, file, fit), typed, { alpha: show * (1 - out), title });
    const total = data.lines.reduce((sum, line) => sum + lineWeight(line), 0);
    const above = scrolled(fit.rows, fit.visible, typed);
    let written = 0;
    for (const [index, line] of data.lines.entries()) {
      written += lineWeight(line) / Math.max(1, total);
      const lift = rng.between(0.15, 0.5);
      const from = 0.1 + 0.7 * written;
      const k = easeInOut(part(p, from, from + 0.14));
      if (line.op !== "+" || k <= 0 || k >= 1) continue;
      const row = clamp(fit.rows.findIndex((item) => item.text === line.text || line.text.startsWith(item.text)) - above, 0, fit.visible - 1);
      const start = { x: box.x + box.w / 2, y: box.y + fit.head + (row + 0.8) * fit.size * 1.45 };
      const [at, tail] = [arc(start, roof, k, lift), arc(start, roof, Math.max(0, k - 0.09), lift)];
      g.beginPath();
      g.moveTo(tail.x, tail.y);
      g.lineTo(at.x, at.y);
      g.lineWidth = 7;
      g.lineCap = "round";
      g.strokeStyle = fade(colors.good, 1 - part(k, 0.85, 1));
      g.stroke();
      glow(g, at, 46, index % 2 ? colors.agent : colors.good);
    }
    glow(g, roof, file.view.w * 1.1, colors.good, 0.8 * part(p, 0.2, 0.5) * (1 - out));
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
    if (!codeBeside(g, shot)) tag(g, scene, summary(file.path, data), { x: roof.x, y: view.y + view.h + 10 }, { size: 24, anchor: "top", alpha: on });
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
    const removing = !data.added && data.removed > 0;
    const floors = clamp(Math.round(Math.sqrt(data.added || data.removed)), 2, 7);
    for (let index = 0; index < floors; index++) {
      const begin = 0.08 + (index / floors) * 0.6;
      const k = part(p, begin, begin + 0.28);
      if (k <= 0 || k >= 1) continue;
      const y = roof.y + quarter - (removing ? k * k : 1 - k * k) * 460;
      g.globalAlpha = part(k, 0, 0.25);
      g.beginPath();
      g.moveTo(roof.x - half, y);
      g.lineTo(roof.x, y - quarter);
      g.lineTo(roof.x + half, y);
      g.lineTo(roof.x + half, y + 20);
      g.lineTo(roof.x, y + quarter + 20);
      g.lineTo(roof.x - half, y + 20);
      g.closePath();
      g.fillStyle = removing ? theme.colors.mutedOnPanel : theme.colors.good;
      g.fill();
      g.beginPath();
      g.moveTo(roof.x - half, y);
      g.lineTo(roof.x, y + quarter);
      g.lineTo(roof.x + half, y);
      g.lineTo(roof.x, y - quarter);
      g.closePath();
      g.fillStyle = mix(removing ? theme.colors.mutedOnPanel : theme.colors.good, "#ffffff", 0.45);
      g.fill();
    }
    g.globalAlpha = 1;
    if (!codeBeside(g, shot)) tag(g, scene, summary(file.path, data), { x: roof.x, y: view.y + view.h + 10 }, { size: 24, anchor: "top", alpha: part(p, 0.05, 0.2) * (1 - out) });
  },
  affect: ({ p, out }) => ({ shake: out ? 0 : 3 * part(p, 0.3, 0.4) }),
});

/** The turning point: everything goes dark except the change. */
export const breakthrough = defineAnimation<"edit">({
  id: "core/breakthrough",
  handles: "edit",
  abstract: false,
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
    // An upright frame has room below the file, where the code does not cover it.
    const isUpright = frame.width < frame.height;
    const style = { wide: isUpright ? frame.safe.w : frame.width * 0.62, high: frame.safe.h * (isUpright ? 0.44 : 0.8), least: 26, most: 48, title: summary(file.path, data) };
    const { w, h } = panel(scene, data.lines, style);
    const place = scene.board || isUpright ? besideFile(scene, file, { w, h }) : { x: roomySide(scene, file) > 0 ? frame.width - 70 - w : 70, y: (frame.height - h) / 2 };
    diff(g, scene, data.lines, { x: place.x, y: place.y + 60 * (1 - show) }, part(p, 0.16, 0.8), { ...style, alpha: clamp(show) * (1 - out) });
  },
  affect: ({ p, out }) => ({ dark: 0.35 * part(p, 0, 0.2) * (1 - out) }),
});
