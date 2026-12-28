import { defineScene, each, letters, shortPath, text } from "@ekonte/stage";
import { codeRows, codeSize, delta, header, shake, type } from "./shared.js";

/** New lines slide in under the file name. */
export const slide = defineScene<"edit">({
  id: "core/slide",
  handles: "edit",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 9 },
  needs: ["hunks"],
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `${header(data.path, delta(data.added, data.removed))}<div class="rows" style="${codeSize(data.lines)}">${codeRows(data.lines)}</div>`,
    timeline(tl, $) {
      const step = (seconds * 0.55) / data.lines.length;
      tl.fromTo($(".row"), { opacity: 0, x: -50 }, { opacity: 1, x: 0, duration: 0.24, stagger: step, ease: "power3.out" }, 0.15);
    },
  }),
});

/** Old lines are struck out and burn away; new ones type themselves in. */
export const burn = defineScene<"edit">({
  id: "core/burn",
  handles: "edit",
  level: "standard",
  seconds: { min: 2, ideal: 4, max: 9 },
  needs: ["hunks"],
  build({ data }, { seconds }) {
    const removed = data.lines.filter((line) => line.op === "-").length;
    return {
      panel: "dark",
      html: `${header(data.path, delta(data.added, data.removed))}<div class="rows" style="${codeSize(data.lines)}">${codeRows(data.lines, true)}</div>`,
      timeline(tl, $) {
        const burnEnd = removed > 0 ? seconds * 0.32 : 0.1;
        const gone = $(".row.del");
        for (const [index, row] of gone.entries()) {
          const at = 0.15 + (index * (burnEnd - 0.4)) / Math.max(1, gone.length);
          tl.fromTo(row, { opacity: 1, x: 0 }, { x: 14, duration: 0.05, repeat: 3, yoyo: true }, at);
          tl.to(row, { opacity: 0.28, x: 0, duration: 0.25 }, at + 0.2);
          tl.fromTo(row, { "--cut": "0%" }, { "--cut": "100%", duration: 0.2, ease: "power2.inOut" }, at);
        }
        type(tl, $(".row.add .ch"), burnEnd, seconds * 0.8 - burnEnd);
      },
    };
  },
});

/** Lines fly in from all sides and lock together while other files light up. */
export const assemble = defineScene<"edit">({
  id: "core/assemble",
  handles: "edit",
  level: "rich",
  seconds: { min: 2.5, ideal: 4.5, max: 9 },
  needs: ["hunks", "others"],
  build({ data }, { seconds, rng }) {
    const lines = data.lines.slice(0, 6);
    const others = data.others.slice(0, 4);
    return {
      panel: "dark",
      html: `${header(data.path, delta(data.added, data.removed))}<div class="rows" style="${codeSize(lines, 310)}">${codeRows(lines)}</div>
        <div class="sites">${each(others, (file) => `<span class="site">${text(shortPath(file.path.split("/").at(-1) ?? "", 15))}</span>`)}</div>`,
      timeline(tl, $, { panel }) {
        const rows = $(".row");
        const step = (seconds * 0.42) / rows.length;
        for (const [index, row] of rows.entries()) {
          const at = 0.12 + index * step;
          tl.fromTo(
            row,
            { x: rng.pick([-1, 1]) * rng.between(500, 900), y: rng.between(-260, 260), rotation: rng.between(-35, 35), opacity: 0 },
            { x: 0, y: 0, rotation: 0, opacity: 1, duration: 0.4, ease: "power4.out" },
            at,
          );
          tl.fromTo(row, { backgroundColor: "rgba(255,255,255,.28)" }, { backgroundColor: "rgba(255,255,255,0)", duration: 0.35 }, at + 0.32);
        }
        const done = 0.12 + rows.length * step + 0.3;
        shake(tl, panel, done, 6);
        tl.fromTo($(".site"), { opacity: 0.25, y: 30 }, { opacity: 1, y: 0, duration: 0.2, stagger: Math.min(0.18, (seconds - done) / 8), ease: "back.out(2)" }, done);
      },
    };
  },
});

/** The turning point: one change, set large, crossed out and rewritten. */
export const rewrite = defineScene<"edit">({
  id: "core/rewrite",
  handles: "edit",
  when: { fix: true },
  level: "standard",
  seconds: { min: 2.5, ideal: 5, max: 9 },
  needs: ["hunks"],
  build({ data }, { seconds }) {
    const before = data.lines.filter((line) => line.op === "-").slice(0, 3);
    const after = data.lines.filter((line) => line.op === "+").slice(0, before.length > 0 ? 4 : 7);
    return {
      html: `${header(data.path, delta(data.added, data.removed))}
        <div class="turn" style="${codeSize([...before, ...after].map((line) => ({ text: line.text.trim() })), 400, 64)}"><div class="was">${each(before, (line) => `<div class="old"><span>${text(line.text.trim())}</span></div>`)}</div>
        <div class="now">${each(after, (line) => `<div class="new">${letters(line.text.trim()) || "&nbsp;"}</div>`)}</div></div>`,
      timeline(tl, $) {
        const rows = $(".old span");
        const cross = seconds * 0.12;
        const each = (seconds * 0.24) / Math.max(1, rows.length);
        for (const [index, row] of rows.entries()) {
          tl.fromTo(row, { "--cut": "0%" }, { "--cut": "100%", duration: each * 0.8, ease: "power2.inOut" }, cross + index * each);
        }
        const start = rows.length > 0 ? seconds * 0.4 : seconds * 0.1;
        tl.to($(".was"), { opacity: 0.6, duration: 0.3 }, start);
        type(tl, $(".new .ch"), start, seconds * 0.36);
        tl.fromTo($(".new"), { backgroundSize: "0% 100%" }, { backgroundSize: "100% 100%", duration: 0.35, stagger: 0.1, ease: "power2.inOut" }, seconds * 0.8);
      },
    };
  },
});

/** For sessions without changed lines: the size of the change, not its text. */
export const weight = defineScene<"edit">({
  id: "core/weight",
  handles: "edit",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 9 },
  build({ data }, { seconds }) {
    const total = Math.max(1, data.added + data.removed);
    const count = Math.min(40, total);
    const blocks = Array.from({ length: count }, (_, index) => (index < Math.round((data.added / total) * count) ? "up" : "down"));
    return {
      html: `${header(data.path)}<div class="blocks">${each(blocks, (kind) => `<i class="${kind}"></i>`)}</div><div class="count">${delta(data.added, data.removed)}</div>`,
      timeline(tl, $) {
        tl.fromTo($(".blocks i"), { scale: 0 }, { scale: 1, duration: 0.2, stagger: (seconds * 0.6) / count, ease: "back.out(2)" }, 0.15);
      },
    };
  },
});

export const EDIT_CSS = `
.row.del::after,.old span::after{content:"";position:absolute;left:-6px;top:50%;height:6px;width:var(--cut,0%);background:currentColor;border-radius:3px}
.row{width:max-content;max-width:none}
.sites{position:absolute;left:0;right:0;bottom:0;display:flex;flex-wrap:wrap;gap:14px;height:128px;align-content:flex-end}
.site{font:500 30px/54px var(--font-code);padding:0 18px;border:3px solid var(--accent-on-dark);color:var(--accent-on-dark);border-radius:8px;white-space:nowrap}
.turn{position:absolute;left:0;right:0;top:80px;bottom:0;display:flex;flex-direction:column;justify-content:center;gap:40px}
.old,.new{font:500 var(--code)/1.45 var(--font-code);white-space:pre-wrap;overflow-wrap:anywhere}
.old{color:var(--bad)}.old span{position:relative;display:inline-block}
.new{color:var(--good);font-weight:800;background:linear-gradient(color-mix(in srgb,var(--good) 16%,transparent),color-mix(in srgb,var(--good) 16%,transparent)) no-repeat 0 0}
.blocks{position:absolute;left:0;top:90px;display:grid;grid-template-columns:repeat(10,1fr);gap:12px;width:100%}
.blocks i{height:62px;border-radius:8px}.blocks .up{background:var(--good)}.blocks .down{background:var(--bad)}
`;
