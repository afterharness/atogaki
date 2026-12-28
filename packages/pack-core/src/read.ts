import { defineScene, each, shortPath, text } from "@ekonte/stage";
import { roll } from "./shared.js";

const base = (path: string) => path.split("/").at(-1) ?? path;

/** File names tick past a window, slowing to a stop on the last one. */
export const ticker = defineScene<"read">({
  id: "core/ticker",
  handles: "read",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 7 },
  needs: ["paths"],
  build({ data }, { seconds }) {
    const paths = data.paths.slice(0, 24);
    return {
      html: `<div class="reel" data-layout-ignore>${each(paths, (path) => `<div class="tick">${text(shortPath(path, 31))}</div>`)}</div><div class="slot"></div>
        <div class="count"><span class="n">0</span> ${data.total === 1 ? "file" : "files"}</div>`,
      timeline(tl, $) {
        const length = Math.min(seconds * 0.75, 0.5 + paths.length * 0.22);
        tl.fromTo($(".reel"), { y: 0 }, { y: -(paths.length - 1) * 84, duration: length, ease: "power2.inOut" }, 0.15);
        roll(tl, $(".n")[0], data.total, 0.15, length);
      },
    };
  },
});

/** Files deal out like a hand of cards. */
export const fan = defineScene<"read">({
  id: "core/fan",
  handles: "read",
  level: "standard",
  seconds: { min: 2, ideal: 3, max: 7 },
  needs: ["paths"],
  build({ data }, { seconds }) {
    const cards = data.paths.slice(0, 7);
    const middle = (cards.length - 1) / 2;
    return {
      html: `${each(cards, (path) => `<div class="card"><b data-fit="28">${text(base(path))}</b><i></i><i></i><i></i><i></i></div>`)}
        <div class="count low"><span class="n">0</span> ${data.total === 1 ? "file" : "files"}</div>`,
      timeline(tl, $) {
        const spread = Math.min(22, 90 / cards.length);
        for (const [index, card] of $(".card").entries()) {
          const offset = index - middle;
          const at = 0.15 + index * Math.min(0.16, (seconds * 0.4) / cards.length);
          tl.fromTo(card, { y: 700, rotation: 0, x: 0 }, { y: Math.abs(offset) * 12, x: offset * (420 / Math.max(3, cards.length)), rotation: offset * spread * 0.45, duration: 0.42, ease: "back.out(1.3)" }, at);
        }
        tl.to($(".card"), { y: "-=14", duration: seconds * 0.4, ease: "sine.inOut" }, seconds * 0.6);
        roll(tl, $(".n")[0], data.total, 0.2, seconds * 0.5);
      },
    };
  },
});

/** The camera flies down a corridor of files and each lights up as it passes. */
export const flight = defineScene<"read">({
  id: "core/flight",
  handles: "read",
  level: "rich",
  seconds: { min: 2, ideal: 3.5, max: 7 },
  needs: ["paths"],
  build({ data }, { seconds, rng }) {
    const count = Math.max(8, Math.min(24, data.paths.length));
    const files = Array.from({ length: count }, (_, index) => data.paths[index % data.paths.length] as string);
    const spots = files.map((_, index) => {
      const side = index % 2 === 0 ? -1 : 1;
      return { x: side * rng.between(150, 330), y: rng.between(-210, 190), z: -index * 300 };
    });
    return {
      panel: "dark",
      html: `<div class="tunnel" data-layout-ignore><div class="rail">${each(files, (path, index) => {
        const spot = spots[index] as (typeof spots)[number];
        return `<div class="slab" style="transform:translate3d(${spot.x - 190}px,${spot.y - 44}px,${spot.z}px)">${text(base(path).slice(0, 18))}</div>`;
      })}</div></div><div class="count lit"><span class="n">0</span> ${data.total === 1 ? "file" : "files"}</div>`,
      timeline(tl, $) {
        const far = (count - 1) * 300;
        const length = seconds * 0.92;
        tl.fromTo($(".rail"), { z: -500 }, { z: far - 120, duration: length, ease: "power1.inOut" }, 0);
        tl.fromTo($(".rail"), { rotationZ: -3 }, { rotationZ: 4, duration: length, ease: "sine.inOut" }, 0);
        for (const [index, slab] of $(".slab").entries()) {
          const at = Math.max(0, (length * (index * 300 - 700 + 500)) / (far + 380));
          tl.to(slab, { backgroundColor: "var(--accent-on-dark)", color: "var(--dark)", duration: 0.12 }, at);
        }
        roll(tl, $(".n")[0], data.total, 0, length);
      },
    };
  },
});

/** One line for a single file, when there is nothing to count. */
export const single = defineScene<"read">({
  id: "core/page",
  handles: "read",
  when: { total: 1 },
  level: "quiet",
  seconds: { min: 1.5, ideal: 2.5, max: 7 },
  needs: ["paths"],
  build: ({ data }, { seconds, rng }) => ({
    html: `<div class="page"><div class="page-name" data-fit="28">${text(shortPath(data.paths[0] ?? "", 26))}</div>${each(Array.from({ length: 8 }), () => `<i style="width:${rng.between(30, 96)}%"></i>`)}<div class="scan"></div></div>`,
    timeline(tl, $) {
      tl.fromTo($(".page"), { y: 60, rotation: 3 }, { y: 0, rotation: -1.5, duration: 0.35, ease: "power3.out" }, 0);
      tl.fromTo($(".scan"), { y: 0 }, { y: 400, duration: seconds * 0.7, ease: "sine.inOut" }, 0.3);
    },
  }),
});

export const READ_CSS = `
.reel{position:absolute;left:0;right:0;top:192px}
.tick{height:84px;font:500 38px/84px var(--font-code);white-space:nowrap;color:var(--ink)}
.slot{position:absolute;left:-24px;right:-24px;top:190px;height:88px;border:5px solid var(--accent);border-radius:12px}
.count{position:absolute;left:0;bottom:-14px;font:400 84px/1.1 var(--font-display);letter-spacing:-.03em;background:var(--light);padding-right:30px}
.count.low{background:none;bottom:-22px}
.count.lit{background:none;color:var(--on-dark)}
.card{position:absolute;left:224px;top:40px;width:320px;height:390px;background:var(--light);border:5px solid var(--ink);border-radius:18px;padding:26px 24px;transform-origin:50% 130%}
.card b{display:block;height:44px;font:500 34px/40px var(--font-code);white-space:nowrap;overflow:hidden;margin-bottom:22px}
.card i,.page i{display:block;height:14px;margin-top:26px;background:var(--muted);opacity:.35;border-radius:7px}
.card i:nth-of-type(2){width:70%}.card i:nth-of-type(3){width:84%}.card i:nth-of-type(4){width:52%}
.tunnel{position:absolute;inset:-48px;perspective:700px;overflow:hidden}
.rail{position:absolute;left:50%;top:50%;transform-style:preserve-3d}
.slab{position:absolute;width:380px;height:88px;border:4px solid var(--accent-on-dark);border-radius:10px;background:var(--dark);color:var(--accent-on-dark);font:500 34px/80px var(--font-code);text-align:center;white-space:nowrap}
.page{position:absolute;left:90px;top:0;width:590px;height:540px;background:var(--light);border:5px solid var(--ink);padding:34px 36px;overflow:hidden}
.page-name{font:500 36px/50px var(--font-code);height:52px;white-space:nowrap}
.scan{position:absolute;left:0;right:0;top:90px;height:46px;background:var(--accent);opacity:.25}
`;
