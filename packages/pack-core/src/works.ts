import { arc, clamp, codeBeside, defineAnimation, easeInOut, easeOut, fade, glow, part, pulse, ring, safeBottom, shortName, tag, tail, top, wrap, write, type Brush, type Point, type Shot } from "@atogaki/stage";
import { names, query } from "./look.js";
import { command, subject } from "./signal.js";

function beam(g: Brush, a: Point, b: Point, color: string, width = 4): void {
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.lineWidth = width;
  g.strokeStyle = color;
  g.stroke();
}

/** Even a change without an excerpt has a file and a size. */
function change(g: Brush, shot: Shot<"edit">): void {
  const { data, scene, visits, agent, out, p } = shot;
  const roof = visits[0] ? top(visits[0].file.view) : agent;
  if (!codeBeside(g, shot)) tag(g, scene, `${tail(shortName(data.path), 30)}  +${data.added} −${data.removed}`, { x: roof.x, y: roof.y + 36 }, { anchor: "top", alpha: part(p, 0, 0.15) * (1 - out) });
}

/** The trolley carries the old section out before it brings the replacement in. */
export const gantry = defineAnimation<"edit">({
  id: "core/gantry",
  handles: "edit",
  draw(g, shot) {
    const { p, out, data, visits, frame, theme: { colors: c } } = shot;
    const view = visits[0]?.file.view;
    if (!view) return;
    const { x, y } = top(view);
    const side = x < frame.width / 2 ? 1 : -1;
    const height = clamp(y - 70, 80, 210);
    g.save();
    g.globalAlpha = part(p, 0, 0.09) * (1 - out);
    g.translate(x, y);
    g.scale(side, 1);
    for (const dx of [150, 174]) beam(g, { x: dx, y: 60 }, { x: dx, y: -height - 54 }, c.agent, 6);
    for (let i = 0; i < height + 50; i += 24) beam(g, { x: 150, y: 60 - i }, { x: 174, y: 36 - i }, c.agent);
    beam(g, { x: -60, y: -height }, { x: 224, y: -height }, c.agent, 12);
    for (const dx of [-50, 220]) beam(g, { x: dx, y: -height }, { x: 162, y: -height - 54 }, c.agent);
    const remove = data.removed > 0 && (!data.added || p < 0.45);
    const k = remove ? part(p, 0.04, data.added ? 0.45 : 0.87) : 1 - part(p, data.removed ? 0.45 : 0.04, 0.87);
    const trolley = 112 * easeInOut(part(k, 0.44, 1));
    const load = -20 - (height - 58) * easeInOut(part(k, 0, 0.62));
    g.fillStyle = c.panel;
    g.fillRect(trolley - 18, -height - 12, 36, 24);
    beam(g, { x: trolley, y: -height }, { x: trolley, y: load - 18 }, c.onPanel);
    for (const dx of [-28, 28]) beam(g, { x: trolley, y: load - 18 }, { x: trolley + dx, y: load }, c.onPanel, 3);
    g.fillStyle = remove ? c.mutedOnPanel : c.good;
    g.fillRect(trolley - 45, load, 90, 22);
    g.fillStyle = c.panel;
    for (let i = -38; i <= 36; i += 15) g.fillRect(trolley + i, load + 5, 9, 12);
    g.restore();
    change(g, shot);
  },
});

/** Two spans meet only as the edit finishes. */
export const splice = defineAnimation<"edit">({
  id: "core/splice",
  handles: "edit",
  spotlight: true,
  needs: ["lines"],
  affect: ({ p, out }) => ({ dark: 0.45 * part(p, 0, 0.12) * (1 - out) }),
  draw(g, shot) {
    const { p, out, visits, agent, theme: { colors: c } } = shot;
    const roof = visits[0] ? top(visits[0].file.view) : agent;
    const side = roof.x > shot.frame.width / 2 ? -1 : 1;
    const a = Math.hypot(agent.x - roof.x, agent.y - roof.y) < 200
      ? { x: roof.x + side * 286, y: Math.max(110, roof.y - 96) }
      : agent;
    const k = easeInOut(part(p, 0.02, 0.8));
    g.globalAlpha = 1 - out;
    for (const start of [a, roof]) {
      const end = arc(start, start === a ? roof : a, k / 2, 0);
      beam(g, start, end, c.panel, 20);
      beam(g, start, end, c.good, 10);
      const peak = { x: start.x, y: start.y - 88 * k };
      beam(g, start, peak, c.agent, 7);
      for (let i = 1; i <= 6; i++) beam(g, peak, arc(start, end, i / 6, 0), c.look, 2);
      glow(g, end, 65, c.good);
    }
    const joint = arc(a, roof, 0.5, 0);
    ring(g, joint, 130 * part(p, 0.76, 1), 8 * (1 - part(p, 0.8, 1)), c.good);
    g.globalAlpha = 1;
    change(g, shot);
  },
});

export const lift = defineAnimation<"edit">({
  id: "core/lift",
  handles: "edit",
  when: { created: true },
  draw(g, shot) {
    const { visits, theme: { colors: c }, p, out } = shot;
    const view = visits[0]?.file.view;
    if (!view) return;
    const { x, y, w, h } = view;
    const rise = easeOut(part(p, 0, 0.65));
    const open = easeInOut(part(p, 0.42, 0.84));
    const floor = y + h * (1 - rise);
    g.globalAlpha = (1 - out) * (1 - part(p, 0.82, 1));
    g.strokeStyle = c.look;
    g.lineWidth = 4;
    g.strokeRect(x - 8, floor - 12, w + 16, y + h - floor + 12);
    for (const side of [-1, 1]) {
      const edge = x + w / 2 + side * w * open / 2;
      g.fillStyle = fade(c.panel, 0.8);
      g.fillRect(edge, floor, side * w * (1 - open) / 2, y + h - floor);
      g.fillStyle = c.agent;
      g.fillRect(edge - 3, floor, 6, y + h - floor);
    }
    glow(g, { x: x + w / 2, y: floor }, 100, c.good);
    g.globalAlpha = 1;
    change(g, shot);
  },
});

export const switchyard = defineAnimation<"run">({
  id: "core/switchyard",
  handles: "run",
  when: { ok: true },
  draw(g, shot) {
    const { p, out, scene, agent, frame, theme: { colors: c } } = shot;
    const center = { x: frame.width / 2, y: frame.height * 0.56 };
    const targets = scene.files.filter(f => f.born > 0.5).map(f => top(f.view)).slice(0, 16);
    if (!targets.length) targets.push(agent);
    const k = part(p, 0.42, 0.95);
    g.globalAlpha = (1 - out) * part(p, 0.25, 0.4);
    beam(g, agent, center, c.look, 6);
    glow(g, arc(agent, center, part(k, 0, 0.24), 0), 62, c.agent);
    for (const [i, target] of targets.entries()) {
      const turn = { x: target.x, y: center.y };
      const t = part(k, 0.2 + i * 0.012, 1);
      beam(g, center, turn, fade(c.look, 0.3));
      beam(g, turn, target, fade(c.look, 0.4));
      if (!t) continue;
      const train = t < 0.5 ? arc(center, turn, t * 2, 0) : arc(turn, target, t * 2 - 1, 0);
      glow(g, train, 48, c.good);
      g.fillStyle = c.good;
      g.fillRect(train.x - 9, train.y - 9, 18, 18);
    }
    g.globalAlpha = 1;
    command(g, shot);
  },
});

export const brownout = defineAnimation<"run">({
  id: "core/brownout",
  handles: "run",
  when: { ok: false },
  affect: ({ p, out }) => ({ dark: 0.55 * part(p, 0.42, 0.68) * (1 - out) }),
  draw(g, shot) {
    const { p, out, agent, scene, frame, theme: { colors: c } } = shot;
    const fault = scene.files.find(file => file.bad > 0.05);
    const at = fault ? top(fault.view) : agent;
    const k = part(p, 0.42, 0.72);
    g.globalAlpha = (1 - out) * part(k, 0, 0.12);
    for (const file of scene.files) {
      const pos = top(file.view);
      const hit = clamp((k - Math.abs(at.x - pos.x) / frame.width) * 6);
      g.fillStyle = fade(c.panel, 0.65 * hit);
      g.fillRect(file.view.x, pos.y, file.view.w, file.view.h);
    }
    const blink = pulse((k * 1.5 + p * 2) % 1);
    glow(g, at, 140 + 90 * blink, c.bad);
    ring(g, at, 42 + blink * 14, 8, c.bad);
    beam(g, { x: at.x, y: at.y - 24 }, { x: at.x, y: at.y + 6 }, c.bad, 10);
    ring(g, { x: at.x, y: at.y + 21 }, 4, 7, c.bad);
    g.globalAlpha = 1;
    command(g, shot);
  },
});

export const periscope = defineAnimation<"read">({
  id: "core/periscope",
  handles: "read",
  draw(g, shot) {
    const { visits, agent, out, theme: { colors: c } } = shot;
    for (const { file, p } of visits) {
      if (p < 0 || p > 1.25) continue;
      const roof = top(file.view);
      const elbow = { x: roof.x, y: Math.min(roof.y - 58, agent.y) };
      g.globalAlpha = (1 - out) * (1 - part(p, 0.85, 1.25));
      for (const dest of [agent, roof]) {
        beam(g, elbow, dest, c.panel, 16);
        beam(g, elbow, dest, c.look, 6);
      }
      ring(g, elbow, 18, 6, c.agent);
      const at = p < 0.6 ? arc(roof, elbow, part(p, 0.2, 0.6), 0) : arc(elbow, agent, part(p, 0.6, 1), 0);
      glow(g, at, 76, c.agent);
      ring(g, at, 10, 9, c.onPanel);
    }
    g.globalAlpha = 1;
    names(g, shot);
  },
});

export const echoMap = defineAnimation<"search">({
  id: "core/echo-map",
  handles: "search",
  draw(g, shot) {
    const { p, out, visits, data, agent, frame, theme: { colors: c } } = shot;
    const k = easeOut(part(p, 0, 0.4));
    g.globalAlpha = (1 - out) * k;
    for (let i = -4; i <= 4; i++) {
      for (const side of [-1, 1]) {
        const a = { x: agent.x + (i - 4) * 65 * k, y: agent.y + side * (i + 4) * 32 };
        const b = { x: agent.x + (i + 4) * 65 * k, y: agent.y + side * (i - 4) * 32 };
        beam(g, a, b, fade(c.look, 0.5), 2);
      }
    }
    for (let i = 0; i < 3; i++) {
      const wave = part(p, 0.16 + i * 0.12, 0.76 + i * 0.12);
      ring(g, agent, 400 * wave, 6 * (1 - wave), c.look);
    }
    for (const v of visits) if (v.p > 0) ring(g, top(v.file.view), 30, 6, c.agent);
    const count = Math.min(20, data.hits ?? 0);
    g.fillStyle = c.agent;
    for (let i = 0; i < count * part(p, 0.4, 0.8); i++) g.fillRect(frame.width / 2 + (i - count / 2) * 20, safeBottom(frame, 60) - 155, 12, 12);
    g.globalAlpha = 1;
    query(g, shot);
  },
});

export const dispatch = defineAnimation<"prompt">({
  id: "core/dispatch",
  handles: "prompt",
  draw(g, { scene, data, theme: { colors: c }, p, out, frame, agent, age }) {
    const first = scene.t - age < 0.01;
    const size = first ? (frame.width > frame.height ? 42 : 32) : 26;
    const w = frame.width * 0.8;
    const lines = wrap(data.text, Math.floor((w - 100) / (size * 0.61)));
    if (data.commit) lines.unshift(data.commit);
    const row = size * 1.55;
    const x = (frame.width - w) / 2;
    const y = Math.max(scene.inset + 34, first ? frame.height * 0.42 - lines.length * row / 2 : 70);
    const k = part(p, 0, 0.63);
    const start = { x: frame.width / 2, y: y + lines.length * row };
    g.globalAlpha = 1 - out;
    beam(g, start, arc(start, agent, part(p, 0.6, 0.95), 0), c.agent, 5);
    glow(g, agent, 150 * part(p, 0.6, 1), c.agent);
    for (const [i, line] of lines.entries()) {
      const roll = clamp(k * lines.length - i);
      const base = y + row * (i + 0.5);
      g.fillStyle = c.panel;
      g.fillRect(x, base - row / 2, w, row - 3);
      g.fillStyle = roll >= 1 ? c.good : c.agent;
      g.fillRect(x + 12, base - size / 3, 12, size * 0.66);
      write(g, scene, line.slice(0, Math.ceil(line.length * (0.1 + 0.9 * roll))), x + 46, base - pulse(roll) * 6, { size, color: c.onPanel, line: i });
      g.fillStyle = fade(c.look, 0.18 * pulse(roll));
      g.fillRect(x, base - row / 2, w, row / 2);
    }
  },
});

export const vault = defineAnimation<"commit">({
  id: "core/vault",
  handles: "commit",
  draw(g, shot) {
    const { p, out, agent, scene, frame, theme: { colors: c } } = shot;
    const x = clamp(agent.x, 190, frame.width - 190);
    const y = clamp(agent.y + 130, 180, safeBottom(frame, 60) - 230);
    const open = 1 - easeInOut(part(p, 0.18, 0.44));
    g.globalAlpha = (1 - out) * part(p, 0, 0.08);
    g.fillStyle = c.panel;
    g.fillRect(x - 158, y - 80, 316, 160);
    for (const f of scene.files.filter(f => f.born > 0.5)) {
      const h = clamp(f.view.h / 3, 15, 120);
      const to = { x: x + clamp(f.view.x / frame.width - 0.5, -0.5, 0.5) * 260, y: y + 60 };
      const at = arc(top(f.view), to, easeOut(part(p, 0, 0.36)));
      g.fillStyle = c.look;
      g.fillRect(at.x, at.y - h, 14, h);
    }
    for (const side of [-1, 1]) {
      g.fillStyle = c.agent;
      g.fillRect(x + side * 155, y - 76, -side * 153 * (1 - open), 152);
    }
    ring(g, { x, y }, 46 * (1 - open), 10, c.panel);
    glow(g, { x, y }, 200, c.agent, pulse(part(p, 0.4, 0.86)));
    g.globalAlpha = 1;
    subject(g, shot);
  },
});

export const courier = defineAnimation<"web">({
  id: "core/courier",
  handles: "web",
  draw(g, { scene, frame, agent, data, p, out, theme: { colors: c } }) {
    const to = { x: frame.width * (agent.x < frame.width / 2 ? 0.78 : 0.22), y: Math.max(scene.inset + 90, 180) };
    const k = easeInOut(p < 0.45 ? part(p, 0.04, 0.45) : 1 - part(p, 0.5, 0.9));
    const at = arc(agent, to, k, -0.12);
    g.globalAlpha = 1 - out;
    g.beginPath();
    for (let i = 0; i <= 40; i++) {
      const point = arc(agent, to, i / 40, -0.12);
      g.lineTo(point.x, point.y);
    }
    g.strokeStyle = c.panel;
    g.lineWidth = 9;
    g.stroke();
    g.strokeStyle = c.look;
    g.lineWidth = 4;
    g.stroke();
    const tint = p > 0.5 && (data.status ?? 0) >= 400 ? c.bad : c.agent;
    glow(g, at, 90, tint);
    beam(g, at, { x: at.x, y: at.y + 24 }, tint);
    g.fillStyle = c.panel;
    g.fillRect(at.x - 34, at.y + 22, 68, 42);
    g.strokeStyle = tint;
    g.strokeRect(at.x - 32, at.y + 24, 64, 38);
    if (p < 0.45 || data.status !== null) {
      g.fillStyle = tint;
      g.fillRect(at.x - 24, at.y + 32, 48, 22);
    }
    tag(g, scene, tail(data.host, 40), to);
  },
});

export const hangar = defineAnimation<"spawn">({
  id: "core/hangar",
  handles: "spawn",
  draw(g, { p, out, scene, agent, frame, data, theme: { colors: c } }) {
    const n = data.agents.length;
    const columns = Math.min(n, frame.width > frame.height ? 4 : 2);
    const spacing = Math.min(410, (frame.width - 90) / columns);
    g.globalAlpha = 1 - out;
    for (const [i, item] of data.agents.entries()) {
      const start = 0.15 + i / n * 0.4;
      const k = easeOut(part(p, start, start + 0.36));
      const x = frame.width / 2 + (i % columns - (columns - 1) / 2) * spacing;
      const y = Math.max(230, scene.inset + 100) + 142 * Math.floor(i / columns);
      const at = arc(agent, { x, y }, k, 0.12);
      const color = scene.agents.find(a => a.id === item.id)?.color ?? c.agent;
      for (let j = 0; j < 8; j++) {
        const lamp = arc(agent, { x, y }, j / 8, 0.12);
        g.fillStyle = fade(color, j / 8 < k ? 0.7 : 0.18);
        g.fillRect(lamp.x, lamp.y, 9, 9);
      }
      glow(g, at, 90, color);
      ring(g, at, 22, 7, color);
      if (k > 0) tag(g, scene, tail(item.name, 26), { x, y: y - 36 }, { alpha: k, size: 22 });
    }
  },
});

export const constellation = defineAnimation<"end">({
  id: "core/constellation",
  handles: "end",
  draw(g, { scene, frame, p, data, agent, theme: { colors: c } }) {
    const paths = new Set(scene.steps.flatMap(({ step }) => [...(step.action === "edit" ? [step.data.path] : []), ...(step.also ?? []).map(f => f.path)]));
    const files = scene.files.filter(f => paths.has(f.path)).sort((a, b) => a.view.x - b.view.x);
    const stars = files.map(f => top(f.view));
    if (!stars.length) stars.push(agent);
    const color = data.ok ? c.agent : c.bad;
    let last: Point | undefined;
    for (const [i, roof] of stars.entries()) {
      const k = easeOut(part(p, 0.06 + 0.26 * i / stars.length, 0.68));
      const dest = { x: frame.width * (0.14 + 0.72 * (i + 0.5) / stars.length), y: frame.safe.y + (data.ok ? 94 : 310) + clamp(roof.y * 0.26, 0, 180) };
      const star = arc(roof, dest, k, 0.14);
      beam(g, roof, star, fade(color, 0.26 * k), 2);
      if (last && data.ok) beam(g, last, star, fade(color, 0.85 * part(p, 0.32, 0.62)), 3);
      glow(g, star, 60, color, k);
      ring(g, star, 9 * k, 6, color);
      last = star;
    }
    tag(g, scene, `${data.files} ${data.files === 1 ? "file" : "files"}  +${data.added} −${data.removed}`, { x: frame.width / 2, y: frame.height - 60 }, { size: 38, color: data.ok ? c.onPanel : c.bad, alpha: part(p, 0.3, 0.42) });
  },
});
