import { arc, clamp, defineAnimation, easeBack, easeInOut, easeOut, fade, glow, middle, part, pulse, ring, rounded, safeArea, tag, terminal, top, wrap, write, type Brush, type Point, type Shot } from "@atogaki/stage";

/** The command in a terminal line, with its last output once it is done. */
export function command(g: Brush, { data, p, out, scene, theme }: Shot<"run">, quick = 0.3): void {
  const color = data.ok ? theme.colors.good : theme.colors.bad;
  const done = p > 0.42;
  const said = data.output.length > 0 ? data.output : data.ok ? [] : [data.exit === null ? "failed" : `exit ${data.exit}`];
  terminal(g, scene, data.command, part(p, 0, quick), {
    alpha: 1 - out,
    ...(done ? { mark: color, lines: said.map((text) => ({ text, color })) } : {}),
  });
}

/** The middle of the scene, where checks start from. */
function heart(scene: Shot["scene"]): Point {
  const views = scene.files.map((file) => middle(file.view));
  if (views.length === 0) return { x: scene.frame.width / 2, y: scene.frame.height / 2 };
  return { x: views.reduce((sum, at) => sum + at.x, 0) / views.length, y: views.reduce((sum, at) => sum + at.y, 0) / views.length };
}

/** How far a wave has got at a file, from 0 to 1, when it has run for `k`. */
const arrival = (from: Point, to: Point, k: number, width: number) => part(k * width, Math.hypot(to.x - from.x, (to.y - from.y) * 2), Math.hypot(to.x - from.x, (to.y - from.y) * 2) + 260);

/** A green wave crosses the ground and every file lights up as it passes. */
export const wave = defineAnimation<"run">({
  id: "core/wave",
  handles: "run",
  when: { ok: true, class: "test" },
  draw(g, shot) {
    const { scene, theme, p, out, frame } = shot;
    const from = heart(scene);
    const k = easeOut(part(p + out * 0.3, 0.42, 1.2));
    if (k > 0 && k < 1) {
      for (const lag of [0, 0.08, 0.16]) {
        const size = Math.max(0, k - lag) * frame.width * 0.9;
        g.beginPath();
        g.ellipse(from.x, from.y, size, size / 2, 0, 0, Math.PI * 2);
        g.lineWidth = 16 * (1 - k) + 2;
        g.strokeStyle = fade(theme.colors.good, 0.8 * (1 - k));
        g.stroke();
      }
    }
    for (const file of scene.files) {
      const hit = arrival(from, middle(file.view), k, frame.width);
      if (file.born > 0.5) glow(g, top(file.view), file.view.w * 1.2, theme.colors.good, pulse(hit) * 1.1);
    }
    command(g, shot);
  },
});

/** A tick pops up over one file after another. */
export const ticks = defineAnimation<"run">({
  id: "core/ticks",
  handles: "run",
  when: { ok: true },
  draw(g, shot) {
    const { scene, theme, p, out } = shot;
    if (!["test", "build", "lint"].includes(shot.data.class)) {
      ring(g, shot.agent, 200 * easeOut(p), 6 * (1 - p), fade(theme.colors.agent, 0.8 * (1 - p)));
      return command(g, shot, 0.5);
    }
    const files = scene.files.filter((file) => file.born > 0.5).sort((a, b) => a.view.x - b.view.x);
    for (const [index, file] of files.entries()) {
      const k = easeBack(part(p, 0.4 + (index / files.length) * 0.35, 0.55 + (index / files.length) * 0.35));
      if (k <= 0) continue;
      const size = clamp(file.view.w * 0.24, 10, 26) * k * (1 - out);
      const at = { x: top(file.view).x, y: file.view.y - size * 1.2 };
      g.beginPath();
      g.arc(at.x, at.y, size, 0, Math.PI * 2);
      g.fillStyle = theme.colors.good;
      g.fill();
      g.beginPath();
      g.moveTo(at.x - size * 0.45, at.y);
      g.lineTo(at.x - size * 0.1, at.y + size * 0.36);
      g.lineTo(at.x + size * 0.48, at.y - size * 0.34);
      g.lineWidth = size * 0.26;
      g.lineCap = "round";
      g.strokeStyle = theme.colors.panel;
      g.stroke();
    }
    command(g, shot);
  },
});

/** Files a failure is about, or the agent's own position. */
const suspects = ({ scene, agent }: Pick<Shot, "scene" | "agent">): Point[] => {
  const files = scene.files.filter((file) => file.bad > 0.05).map((file) => top(file.view));
  return files.length > 0 ? files : [agent];
};

/** Lightning strikes whatever broke, and the lights go out. */
export const strike = defineAnimation<"run">({
  id: "core/strike",
  handles: "run",
  when: { ok: false },
  draw(g, shot) {
    const { theme, p, out, rng } = shot;
    const flash = part(p, 0.42, 0.45) * (1 - part(p, 0.5, 0.95));
    for (const at of suspects(shot)) {
      if (flash > 0) {
        g.beginPath();
        let x = at.x + rng.between(-160, 160);
        g.moveTo(x, -20);
        for (let k = 1; k <= 7; k++) {
          x += (at.x - x) * (k / 7) + rng.between(-60, 60) * (1 - k / 7);
          g.lineTo(k === 7 ? at.x : x, -20 + ((at.y + 20) * k) / 7);
        }
        g.lineWidth = 16 * flash;
        g.strokeStyle = fade(theme.colors.bad, 0.5 * flash);
        g.stroke();
        g.lineWidth = 6 * flash;
        g.strokeStyle = fade("#ffffff", flash);
        g.stroke();
      }
      glow(g, at, 280, theme.colors.bad, part(p, 0.42, 0.5) * (1 - out));
    }
    command(g, shot);
  },
  affect: ({ p, out }) => ({ shake: 16 * part(p, 0.42, 0.44) * (1 - part(p, 0.5, 0.85)), dark: 0.3 * part(p, 0.4, 0.45) * (1 - out) }),
});

/** The ground jumps, and red rings run out from what broke. */
export const quake = defineAnimation<"run">({
  id: "core/quake",
  handles: "run",
  when: { ok: false },
  draw(g, shot) {
    const { theme, p, out, frame } = shot;
    for (const at of suspects(shot)) {
      for (const delay of [0.42, 0.52, 0.62]) {
        const k = easeOut(part(p + out * 0.3, delay, delay + 0.6));
        if (k <= 0 || k >= 1) continue;
        g.beginPath();
        g.ellipse(at.x, at.y + 60, frame.width * 0.4 * k, frame.width * 0.2 * k, 0, 0, Math.PI * 2);
        g.lineWidth = 14 * (1 - k) + 2;
        g.strokeStyle = fade(theme.colors.bad, 0.85 * (1 - k));
        g.stroke();
      }
    }
    const edge = part(p, 0.42, 0.5) * (1 - part(p + out, 0.8, 1.6));
    const frameLight = g.createRadialGradient(frame.width / 2, frame.height / 2, Math.min(frame.width, frame.height) * 0.4, frame.width / 2, frame.height / 2, Math.max(frame.width, frame.height) * 0.62);
    frameLight.addColorStop(0, fade(theme.colors.bad, 0));
    frameLight.addColorStop(1, fade(theme.colors.bad, 0.55 * edge));
    g.fillStyle = frameLight;
    g.fillRect(0, 0, frame.width, frame.height);
    command(g, shot);
  },
  affect: ({ p }) => ({ shake: 24 * part(p, 0.42, 0.44) * (1 - part(p, 0.5, 1)) }),
});

/** Packages come down all over town. */
export const cargo = defineAnimation<"run">({
  id: "core/cargo",
  handles: "run",
  when: { class: "install", ok: true },
  draw(g, shot) {
    const { rng, p, out, frame, theme } = shot;
    for (let index = 0; index < 14; index++) {
      const [x, y, begin] = [rng.between(0.12, 0.88) * frame.width, rng.between(0.35, 0.8) * frame.height, rng.between(0.1, 0.55)];
      const k = part(p, begin, begin + 0.4);
      if (k <= 0) continue;
      const at = y - (1 - easeOut(k)) * 520;
      g.globalAlpha = 1 - out;
      if (k < 1) {
        g.beginPath();
        g.arc(x, at - 46, 34, Math.PI, 0);
        g.fillStyle = theme.colors.onPanel;
        g.fill();
        g.beginPath();
        for (const dx of [-32, 32]) {
          g.moveTo(x + dx, at - 46);
          g.lineTo(x, at - 14);
        }
        g.lineWidth = 2;
        g.strokeStyle = theme.colors.onPanel;
        g.stroke();
      }
      g.fillStyle = theme.colors.agent;
      g.fillRect(x - 16, at - 16, 32, 32);
      g.fillStyle = fade(theme.colors.panel, 0.55);
      g.fillRect(x - 3, at - 16, 6, 32);
    }
    g.globalAlpha = 1;
    command(g, shot);
  },
});

/** A request goes up out of the frame and its answer comes back. */
export const uplink = defineAnimation<"web">({
  id: "core/uplink",
  handles: "web",
  draw(g, { data, p, out, scene, theme, agent, frame }) {
    const { host, status } = data;
    const far = { x: clamp(agent.x + 420, 200, frame.width - 200), y: -40 };
    const color = status !== null && status >= 400 ? theme.colors.bad : theme.colors.look;
    g.beginPath();
    for (let k = 0; k <= 1; k += 0.04) {
      const at = arc(agent, far, k, 0.12);
      k === 0 ? g.moveTo(at.x, at.y) : g.lineTo(at.x, at.y);
    }
    g.setLineDash([4, 16]);
    g.lineWidth = 4;
    g.lineCap = "round";
    g.strokeStyle = fade(color, 0.8 * part(p, 0, 0.15) * (1 - out));
    g.stroke();
    g.setLineDash([]);
    for (const [from, back] of [[0.05, false], [0.12, false], [0.55, true], [0.62, true], [0.69, true]] as const) {
      const k = easeInOut(part(p, from, from + 0.3));
      if (k <= 0 || k >= 1) continue;
      const at = arc(agent, far, back ? 1 - k : k, 0.12);
      glow(g, at, 60, color);
      g.fillStyle = back ? color : theme.colors.onPanel;
      g.fillRect(at.x - 9, at.y - 9, 18, 18);
    }
    tag(g, scene, host, arc(agent, far, 0.62, 0.12), { size: 28, anchor: "center", alpha: part(p, 0.05, 0.2) * (1 - out) });
  },
});

/** The subject of a commit, marked like in a log. */
export function subject(g: Brush, { data, p, out, scene, theme }: Shot<"commit">): void {
  terminal(g, scene, data.subject, part(p, 0, 0.35), { alpha: 1 - out, from: "●", mark: theme.colors.agent });
}

/** The frame closes on the scene like a camera, and a flash keeps it. */
export const snapshot = defineAnimation<"commit">({
  id: "core/snapshot",
  handles: "commit",
  draw(g, shot) {
    const { p, out, frame, theme } = shot;
    const k = easeOut(part(p, 0, 0.5));
    const gap = 30 + 60 * k;
    const [l, t, r, b, arm] = [gap, gap, frame.width - gap, frame.height - gap, 110];
    g.beginPath();
    for (const [x, y, dx, dy] of [[l, t, 1, 1], [r, t, -1, 1], [l, b, 1, -1], [r, b, -1, -1]] as const) {
      g.moveTo(x + dx * arm, y);
      g.lineTo(x, y);
      g.lineTo(x, y + dy * arm);
    }
    g.lineWidth = 8;
    g.strokeStyle = fade(theme.colors.onPanel, k * (1 - out));
    g.stroke();
    g.fillStyle = fade("#ffffff", 0.55 * part(p, 0.4, 0.44) * (1 - part(p, 0.44, 0.72)));
    g.fillRect(0, 0, frame.width, frame.height);
    subject(g, shot);
  },
});

/** Every changed file sends a spark to the agent, which holds them as one. */
export const gatherUp = defineAnimation<"commit">({
  id: "core/gather",
  handles: "commit",
  draw(g, shot) {
    const { p, scene, theme, agent, out } = shot;
    const files = scene.files.filter((file) => file.touch === "edit");
    for (const [index, file] of files.entries()) {
      const begin = 0.02 + (index / files.length) * 0.14;
      const k = easeInOut(part(p, begin, begin + 0.26));
      if (k <= 0 || k >= 1) continue;
      const at = arc(top(file.view), agent, k, 0.25);
      glow(g, at, 42, theme.colors.agent);
      g.fillStyle = theme.colors.onPanel;
      g.beginPath();
      g.arc(at.x, at.y, 6, 0, Math.PI * 2);
      g.fill();
    }
    const flash = part(p, 0.4, 0.46) * (1 - out);
    ring(g, agent, 40 + 260 * easeOut(part(p + out * 0.3, 0.42, 1)), 10 * flash, fade(theme.colors.agent, flash));
    glow(g, agent, 200, theme.colors.agent, flash);
    subject(g, shot);
  },
});

/** New agents leave the first one, each with its job. */
export const split = defineAnimation<"spawn">({
  id: "core/split",
  handles: "spawn",
  draw(g, { data, p, out, scene, theme, agent }) {
    const { agents } = data;
    const k = easeOut(part(p, 0.15, 0.7));
    ring(g, agent, 320 * k, 12 * (1 - k), theme.colors.look);
    for (const [index, item] of agents.entries()) {
      const angle = Math.PI * (1.1 + (0.8 * (index + 0.5)) / agents.length);
      const at = { x: agent.x + Math.cos(angle) * 460 * k, y: agent.y + 170 + Math.sin(angle) * 260 * k + (index % 2) * 60 };
      g.beginPath();
      g.moveTo(agent.x, agent.y);
      g.lineTo(at.x, at.y);
      g.lineWidth = 3;
      g.strokeStyle = fade(theme.colors.look, 0.7 * (1 - out));
      g.stroke();
      glow(g, at, 70, theme.colors.look, 1 - out);
      if (item.name) tag(g, scene, item.name, at, { size: 24, anchor: "center", alpha: part(p, 0.25, 0.5) * (1 - out) });
    }
  },
});

/** The numbers of the whole session, once, when the camera has pulled back. */
export const reveal = defineAnimation<"end">({
  id: "core/reveal",
  handles: "end",
  draw(g, { data, p, age, scene, theme, rng, frame }) {
    const { ok, files, added, removed } = data;
    if (ok) {
      const lit = scene.files.filter((file) => file.touch === "edit").sort((a, b) => a.view.x - b.view.x);
      for (const [index, file] of lit.entries()) {
        const k = part(age, 0.35 + (index / lit.length) * 0.7, 1.35 + (index / lit.length) * 0.7);
        const from = top(file.view);
        for (let spark = 0; spark < 7; spark++) {
          const [drift, up] = [rng.between(-70, 70), rng.between(90, 260)];
          if (k <= 0 || k >= 1) continue;
          g.fillStyle = fade(spark % 2 ? theme.colors.agent : theme.colors.good, 1 - k);
          g.fillRect(from.x + drift * k, from.y - up * easeOut(k), 7, 7);
        }
        glow(g, from, file.view.w * 1.1, theme.colors.good, pulse(k));
      }
    }
    const text = `${files.toLocaleString("en-US")} ${files === 1 ? "file" : "files"}  +${added.toLocaleString("en-US")}${removed ? ` −${removed.toLocaleString("en-US")}` : ""}`;
    if (files > 0) tag(g, scene, text, { x: frame.width / 2, y: frame.height - 60 }, { size: 38, alpha: part(p, 0.3, 0.42), color: ok ? theme.colors.onPanel : theme.colors.bad });
  },
});

/**
 * The prompt as it was typed. The first one fills the frame, then shrinks
 * into the agent. Later ones pass across the top while the work goes on.
 */
export const entry = defineAnimation<"prompt">({
  id: "core/prompt",
  handles: "prompt",
  abstract: false,
  draw(g, { data, p, out, age, scene, theme, frame, agent }) {
    const { text, commit } = data;
    const { colors } = theme;
    const first = scene.t - age < 0.01;
    const wide = frame.width * (first ? 0.76 : 0.6);
    const size = first ? (text.length < 90 ? 54 : text.length < 170 ? 44 : 36) * Math.min(1, frame.width / 1500) : 30;
    const lines = wrap(text, Math.floor((wide - size * 3.4) / (size * 0.602)));
    const row = size * 1.45;
    const head = commit ? row : 0;
    const box = { w: lines.length === 1 ? Math.min(wide, (lines[0] as string).length * size * 0.602 + size * 3.4) : wide, h: lines.length * row + size * 1.3 + head };
    if (commit) box.w = Math.max(box.w, (commit.length + 9) * size * 0.602 + size * 3.4);
    const show = first ? 1 : easeOut(part(p, 0, 0.12));
    if (first) {
      g.fillStyle = fade(colors.panel, 0.45 * (1 - out));
      g.fillRect(0, 0, frame.width, frame.height);
    }
    const center = first ? { x: frame.width / 2, y: frame.height / 2 } : { x: frame.width / 2, y: safeArea(frame, 60).y + box.h / 2 - 80 * (1 - show) };
    const away = first ? easeInOut(out) : 0;
    g.globalAlpha = first ? 1 - part(out, 0.7, 1) : show * (1 - out);
    g.translate(center.x + (agent.x - center.x) * away, center.y + (agent.y - center.y) * away);
    g.scale(1 - 0.95 * away, 1 - 0.95 * away);
    g.fillStyle = colors.panel;
    rounded(g, { x: -box.w / 2, y: -box.h / 2, ...box }, size * 0.35);
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = fade(colors.agent, 0.8);
    g.stroke();
    const left = -box.w / 2 + size * 0.9;
    const from = -box.h / 2 + size * 0.65 + row / 2;
    if (commit) write(g, scene, `git show ${commit}`, left, from, { size: size * 0.8, color: colors.mutedOnPanel });
    write(g, scene, commit ? "●" : ">", left, from + head, { size, color: colors.agent, weight: 800 });
    const total = lines.reduce((sum, line) => sum + line.length, 0);
    let typed = Math.round(total * clamp(0.12 + part(p, 0, 0.72)));
    for (const [index, line] of lines.entries()) {
      const shown = line.slice(0, Math.max(0, typed));
      const y = from + head + index * row;
      write(g, scene, shown, left + size * 1.2, y, { size, color: colors.onPanel });
      if (typed > 0 && typed <= line.length) {
        g.fillStyle = colors.agent;
        g.fillRect(left + size * 1.25 + shown.length * size * 0.6, y - size * 0.55, size * 0.5, size * 1.05);
      }
      typed -= line.length;
    }
  },
});
