import type { BeatOf } from "@ekonte/schema/browser";
import { defineScene, each, text } from "@ekonte/stage";
import { roll } from "./shared.js";

type Data = BeatOf<"payoff">["data"];

const stats = (data: Data) =>
  each(data.stats, (stat) => `<div class="stat"><b class="n">${stat.value.toLocaleString("en-US")}</b><span>${text(stat.label)}</span></div>`);

/** Totals on one card. */
export const card = defineScene<"payoff">({
  id: "core/card",
  handles: "payoff",
  level: "quiet",
  seconds: { min: 1.5, ideal: 4, max: 8 },
  build: ({ data }) => ({
    html: `<div class="stats">${stats(data)}</div>`,
    timeline(tl, $) {
      tl.fromTo($(".stat"), { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.3, stagger: 0.14, ease: "power3.out" }, 0.1);
    },
  }),
});

/** Counters roll up over a bar of everything added and removed. */
export const counters = defineScene<"payoff">({
  id: "core/counters",
  handles: "payoff",
  level: "standard",
  seconds: { min: 2.5, ideal: 4, max: 8 },
  build({ data }, { seconds }) {
    const added = data.files.reduce((sum, file) => sum + file.added, 0);
    const removed = data.files.reduce((sum, file) => sum + file.removed, 0);
    const share = (added / Math.max(1, added + removed)) * 100;
    return {
      html: `<div class="stats short">${stats(data)}</div>${added + removed > 0 ? `<div class="ratio"><i class="up" style="width:${share}%"></i><i class="down" style="width:${100 - share}%"></i></div>` : ""}`,
      timeline(tl, $) {
        tl.fromTo($(".stat"), { opacity: 0 }, { opacity: 1, duration: 0.15, stagger: 0.12 }, 0.05);
        for (const [index, element] of $(".n").entries()) {
          roll(tl, element, data.stats[index]?.value ?? 0, 0.1 + index * 0.12, seconds * 0.4);
        }
        tl.fromTo($(".ratio"), { scaleX: 0 }, { scaleX: 1, duration: seconds * 0.4, ease: "power3.inOut" }, 0.2);
      },
    };
  },
});

/** Packs weighted rectangles into a box, largest first, in alternating strips. */
function pack(weights: number[], box: { x: number; y: number; w: number; h: number }): (typeof box)[] {
  if (weights.length <= 1) return weights.length === 1 ? [box] : [];
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let split = 1;
  let first = weights[0] as number;
  while (split < weights.length - 1 && first < total / 2) first += weights[split++] as number;
  const share = first / total;
  const wide = box.w >= box.h;
  const a = wide ? { ...box, w: box.w * share } : { ...box, h: box.h * share };
  const b = wide ? { ...box, x: box.x + a.w, w: box.w - a.w } : { ...box, y: box.y + a.h, h: box.h - a.h };
  return [...pack(weights.slice(0, split), a), ...pack(weights.slice(split), b)];
}

/** Every changed file flies in and the pieces close up into one finished block. */
export const reassemble = defineScene<"payoff">({
  id: "core/reassemble",
  handles: "payoff",
  level: "rich",
  seconds: { min: 3, ideal: 4.5, max: 8 },
  build({ data }, { seconds, rng }) {
    const files = data.files.slice(0, 40);
    const weights = files.map((file) => Math.sqrt(file.added + file.removed) + 4);
    const tiles = pack(weights, { x: 0, y: 0, w: 764, h: 290 });
    return {
      html: `<div class="mosaic" data-layout-ignore>${each(tiles, (tile, index) => {
        const file = files[index] as Data["files"][number];
        return `<i class="tile ${file.removed > file.added ? "down" : "up"}" style="left:${tile.x + 3}px;top:${tile.y + 3}px;width:${Math.max(4, tile.w - 6)}px;height:${Math.max(4, tile.h - 6)}px"></i>`;
      })}</div><div class="stats strip">${stats({ ...data, stats: data.stats.slice(0, 3) })}</div>`,
      timeline(tl, $) {
        const tilesIn = $(".tile");
        const step = (seconds * 0.26) / Math.max(1, tilesIn.length);
        for (const [index, tile] of tilesIn.entries()) {
          tl.fromTo(tile, { x: rng.between(-900, 900), y: rng.between(-700, -300), rotation: rng.between(-180, 180), opacity: 0 }, { x: 0, y: 0, rotation: 0, opacity: 1, duration: 0.5, ease: "power4.out" }, 0.05 + index * step);
        }
        const shut = seconds * 0.26 + 0.5;
        tl.fromTo($(".mosaic"), { filter: "brightness(1)" }, { filter: "brightness(1.5)", duration: 0.1, repeat: 1, yoyo: true }, shut);
        tl.fromTo($(".stat"), { opacity: 0 }, { opacity: 1, duration: 0.15, stagger: 0.1 }, seconds * 0.2);
        for (const [index, element] of $(".n").entries()) roll(tl, element, data.stats[index]?.value ?? 0, seconds * 0.2 + index * 0.1, seconds * 0.35);
      },
    };
  },
});

export const PAYOFF_CSS = `
.stats{position:absolute;inset:16px 0 0;display:grid;grid-template-columns:1fr 1fr;align-content:space-evenly;gap:20px 30px}
.stats.short{bottom:90px}
.stat b{display:block;font:400 128px/1 var(--font-display);letter-spacing:-.05em}
.stat span{font:600 38px/1.2 var(--font-body);white-space:nowrap;color:var(--muted)}
.ratio{position:absolute;left:0;right:0;bottom:6px;height:56px;display:flex;transform-origin:0 50%}
.ratio .up,.tile.up{background:var(--good)}.ratio .down,.tile.down{background:var(--bad)}
.mosaic{position:absolute;left:0;top:0}
.tile{position:absolute}
.stats.strip{top:316px;grid-template-columns:auto auto auto;justify-content:space-between;align-content:end;gap:16px}
.strip .stat b{font-size:88px}.strip .stat span{font-size:28px}
`;
