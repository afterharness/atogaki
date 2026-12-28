import {
  codeSize, defineScene, each, letters, plural, roll, shake, shortPath, text, type,
  type Rng, type Timeline,
} from "@ekonte/stage";
import { BOSS, COIN, HERO, sparks, sprite, STAR } from "./sprites.js";

/** Blinks elements a fixed number of times, ending visible. */
const blink = (tl: Timeline, targets: HTMLElement[], at: number, times = 3, every = 0.16) =>
  tl.fromTo(targets, { opacity: 0 }, { opacity: 1, duration: 0.01, repeat: (times - 1) * 2, repeatDelay: every / 2, yoyo: true }, at);

/** Throws sparks outward from where they sit. */
function explode(tl: Timeline, bits: HTMLElement[], rng: Rng, at: number): void {
  tl.set(bits, { opacity: 0 }, 0);
  for (const bit of bits) {
    const angle = rng.between(0, Math.PI * 2);
    const reach = rng.between(90, 420);
    tl.set(bit, { opacity: 1 }, at);
    tl.fromTo(bit, { x: 0, y: 0 }, { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, duration: 0.7, ease: "steps(10)" }, at);
    tl.to(bit, { opacity: 0, duration: 0.01 }, at + rng.between(0.4, 0.7));
  }
}

/** The title screen: the hook word, with the hero and the boss facing off. */
export const title = defineScene<"open">({
  id: "arcade/title",
  handles: "open",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 5 },
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `<div class="logo ${data.tone}" data-fit="60">${text(data.stamp)}</div>
      <div class="versus" data-layout-ignore><div class="hero">${sprite(HERO, 162)}</div><div class="foe">${sprite(data.tone === "bad" ? BOSS : STAR, 208)}</div></div><div class="ground" data-layout-ignore></div>`,
    timeline(tl, $, { panel }) {
      tl.fromTo($(".logo"), { y: -14 }, { y: 0, duration: 0.2, ease: "steps(3)" }, 0.05);
      const hops = Math.max(2, Math.floor(seconds / 0.7));
      tl.fromTo($(".hero"), { y: 0 }, { y: -46, duration: 0.18, ease: "steps(4)", repeat: hops * 2 - 1, yoyo: true, repeatDelay: 0.1 }, 0.2);
      tl.fromTo($(".foe"), { x: 0 }, { x: -60, duration: 0.3, ease: "steps(4)", repeat: hops - 1, yoyo: true, repeatDelay: 0.25 }, 0.3);
      if (data.tone === "bad") shake(tl, panel, 0.25, 16);
    },
  }),
});

/** The ask arrives as dialogue, spoken to the hero. */
export const quest = defineScene<"prompt">({
  id: "arcade/quest",
  handles: "prompt",
  level: "quiet",
  seconds: { min: 2, ideal: 4, max: 8 },
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `<div class="dialog"><div class="say" data-fit="34">${letters(data.text)}</div></div><div class="listener" data-layout-ignore>${sprite(HERO, 117)}</div>`,
    timeline(tl, $) {
      type(tl, $(".say .ch"), 0.15, seconds * 0.45);
      tl.fromTo($(".listener"), { y: 0 }, { y: -10, duration: 0.2, ease: "steps(1)", repeat: Math.floor(seconds / 0.45), yoyo: true, repeatDelay: 0.2 }, 0);
    },
  }),
});

/** Files are coins: the hero runs along and picks them up. */
export const collect = defineScene<"read">({
  id: "arcade/collect",
  handles: "read",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build({ data }, { seconds }) {
    const files = data.paths.slice(0, 6);
    const spread = 600 / Math.max(1, files.length);
    return {
      panel: "dark",
      html: `<div class="got"><span class="n">0</span><small>${plural(data.total, "file").replace(/^\S+ /, "")}</small></div>
        <div class="pickup">${each(files, (path) => `<div>${text(shortPath(path, 19))}</div>`)}</div>
        <div class="track" data-layout-ignore>${each(files, (_, index) => `<div class="coin" style="left:${120 + index * spread}px">${sprite(COIN, 56)}</div>`)}<div class="runner">${sprite(HERO, 108)}</div></div><div class="ground" data-layout-ignore></div>`,
      timeline(tl, $) {
        const run = seconds * 0.72;
        const labels = $(".pickup div");
        tl.fromTo($(".runner"), { x: -120 }, { x: 640, duration: run, ease: `steps(${Math.round(run * 12)})` }, 0.05);
        tl.set(labels, { opacity: 0 }, 0);
        for (const [index, coin] of $(".coin").entries()) {
          const at = 0.05 + (run * (180 + index * spread)) / 760;
          tl.to(coin, { y: -110, duration: 0.2, ease: "steps(5)" }, at);
          tl.to(coin, { opacity: 0, duration: 0.01 }, at + 0.22);
          tl.set(labels[index] as HTMLElement, { opacity: 1 }, at);
        }
        roll(tl, $(".n")[0], data.total, 0.2, run);
      },
    };
  },
});

/** A dark dungeon map: tiles light up row by row and matches glow. */
export const dungeon = defineScene<"search">({
  id: "arcade/dungeon",
  handles: "search",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build({ data }, { seconds, rng }) {
    const columns = 12;
    const rows = 6;
    const hits = Math.min(14, data.hits ?? 3);
    const glow = new Set(rng.shuffle(Array.from({ length: columns * rows }, (_, index) => index)).slice(0, hits));
    return {
      panel: "dark",
      html: `<div class="query"><b>FIND</b> <span data-fit="34">${letters(data.query)}</span></div>
        <div class="map" data-layout-ignore>${each(Array.from({ length: columns * rows }), (_, index) => `<i class="${glow.has(index) ? "hit" : ""}"></i>`)}</div>
        ${data.hits === null ? "" : `<div class="tally"><span class="n">0</span> ${data.hits === 1 ? "hit" : "hits"}</div>`}`,
      timeline(tl, $) {
        type(tl, $(".query .ch"), 0.05, seconds * 0.2);
        const from = seconds * 0.22;
        const step = (seconds * 0.45) / columns;
        for (const [index, tile] of $(".map i").entries()) {
          const at = from + (index % columns) * step;
          tl.fromTo(tile, { opacity: 0.16 }, { opacity: 1, duration: 0.01 }, at);
          if (!glow.has(index)) tl.to(tile, { opacity: 0.38, duration: 0.01 }, at + step * 1.6);
          else tl.fromTo(tile, { scale: 1 }, { scale: 1.3, duration: 0.12, ease: "steps(2)", repeat: 1, yoyo: true }, at);
        }
        roll(tl, $(".n")[0], data.hits ?? 0, from, seconds * 0.45);
      },
    };
  },
});

/** Changed lines drop into the well like blocks and lock. */
export const stack = defineScene<"edit">({
  id: "arcade/stack",
  handles: "edit",
  level: "quiet",
  seconds: { min: 1.5, ideal: 4, max: 9 },
  needs: ["hunks"],
  build({ data }, { seconds }) {
    const lines = data.lines.slice(0, 8);
    return {
      panel: "dark",
      html: `<div class="top"><span>${text(shortPath(data.path, 22))}</span><span class="gain">+${data.added}</span></div>
        <div class="well" style="${codeSize(lines, 440)}">${each(lines, (line) => `<div class="brick ${line.op === "+" ? "add" : line.op === "-" ? "del" : "ctx"}">${text(line.text) || "&nbsp;"}</div>`)}</div>`,
      timeline(tl, $, { art }) {
        const bricks = $(".brick").reverse();
        const step = (seconds * 0.6) / bricks.length;
        for (const [index, brick] of bricks.entries()) {
          const at = 0.1 + index * step;
          tl.fromTo(brick, { y: -620 }, { y: 0, duration: Math.min(0.4, step * 1.4), ease: "steps(7)" }, at);
          tl.fromTo(brick, { filter: "brightness(2.2)" }, { filter: "brightness(1)", duration: 0.14, ease: "steps(2)" }, at + Math.min(0.4, step * 1.4));
        }
        shake(tl, art, 0.1 + bricks.length * step, 5);
      },
    };
  },
});

/** For edits without visible lines: a wall of blocks sized by the change. */
export const wall = defineScene<"edit">({
  id: "arcade/wall",
  handles: "edit",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 9 },
  build({ data }, { seconds, rng }) {
    const total = Math.max(1, data.added + data.removed);
    const count = Math.min(40, total);
    const up = Math.round((data.added / total) * count);
    const order = rng.shuffle(Array.from({ length: count }, (_, index) => index));
    return {
      panel: "dark",
      html: `<div class="top"><span>${text(shortPath(data.path, 30))}</span></div><div class="tiles" data-layout-ignore>${each(order, (_, index) => `<i class="${index < up ? "up" : "down"}"></i>`)}</div>
        <div class="tally"><b class="plus">+${data.added}</b>${data.removed > 0 ? ` <b class="minus">-${data.removed}</b>` : ""}</div>`,
      timeline(tl, $) {
        const tiles = $(".tiles i");
        for (const [index, tile] of order.entries()) {
          tl.fromTo(tiles[tile] as HTMLElement, { y: -600, opacity: 0 }, { y: 0, opacity: 1, duration: 0.25, ease: "steps(5)" }, 0.05 + (index * seconds * 0.6) / count);
        }
      },
    };
  },
});

/** The fix is a power-up: the old line is knocked out, the new one shines. */
export const powerup = defineScene<"edit">({
  id: "arcade/powerup",
  handles: "edit",
  when: { fix: true },
  level: "quiet",
  seconds: { min: 2.5, ideal: 5, max: 9 },
  needs: ["hunks"],
  build({ data }, { seconds, rng }) {
    const before = data.lines.filter((line) => line.op === "-").slice(0, 2).map((line) => line.text.trim());
    const after = data.lines.filter((line) => line.op === "+").slice(0, before.length > 0 ? 3 : 5).map((line) => line.text.trim());
    return {
      panel: "dark",
      html: `<div class="top"><span>${text(shortPath(data.path, 22))}</span><span class="gain">POWER UP</span></div>
        <div class="swap" style="${codeSize([...before, ...after].map((line) => ({ text: line })), 260, 58)}">
        ${each(before, (line) => `<div class="old">${text(line)}</div>`)}${each(after, (line) => `<div class="new">${letters(line) || "&nbsp;"}</div>`)}</div>
        <div class="item" data-layout-ignore>${sprite(STAR, 126)}</div><div class="burst" data-layout-ignore>${sparks(rng, 26, "bit")}</div>`,
      timeline(tl, $) {
        const hit = seconds * 0.24;
        tl.fromTo($(".item"), { y: 60 }, { y: 0, duration: 0.24, ease: "steps(4)", repeat: Math.floor((seconds * 0.8) / 0.3), yoyo: true, repeatDelay: 0.06 }, 0);
        tl.fromTo($(".old"), { opacity: 1, x: 0 }, { x: 18, duration: 0.05, repeat: 5, yoyo: true }, hit);
        tl.to($(".old"), { opacity: 0.55, textDecorationColor: "var(--bad-on-dark)", duration: 0.01 }, hit + 0.3);
        type(tl, $(".new .ch"), hit + 0.35, seconds * 0.3);
        explode(tl, $(".bit"), rng, hit + 0.35);
        tl.fromTo($(".new"), { filter: "brightness(1)" }, { filter: "brightness(1.7)", duration: 0.12, ease: "steps(1)", repeat: 5, yoyo: true }, seconds * 0.72);
      },
    };
  },
});

/** A failing check is a boss fight: every attempt lands, and the boss shrugs. */
export const boss = defineScene<"shell">({
  id: "arcade/boss",
  handles: "shell",
  when: { ok: false },
  level: "quiet",
  seconds: { min: 1.5, ideal: 4, max: 8 },
  build({ data }, { seconds }) {
    const tries = Math.max(1, data.tries);
    const rounds = Math.min(6, tries);
    return {
      panel: "dark",
      html: `<div class="top"><span class="cmd-line">${letters(data.command)}</span></div>
        <div class="life" data-layout-ignore><i></i></div>
        <div class="arena" data-layout-ignore><div class="hero">${sprite(HERO, 144)}</div><div class="shot"></div><div class="foe">${sprite(BOSS, 247)}</div></div>
        <div class="lost">Try <b class="n">1</b></div>
        ${data.output[0] ? `<div class="log">${text(data.output.at(0) ?? "")}</div>` : ""}`,
      timeline(tl, $, { panel }) {
        type(tl, $(".cmd-line .ch"), 0.05, seconds * 0.14);
        const from = seconds * 0.16;
        const step = (seconds * 0.5) / rounds;
        const counter = $(".n")[0];
        const state = { value: 1 };
        for (let round = 0; round < rounds; round++) {
          const at = from + round * step;
          const value = round === rounds - 1 ? tries : Math.ceil(((round + 1) * tries) / rounds);
          const flight = Math.min(0.2, step * 0.4);
          tl.fromTo($(".shot"), { x: 0, opacity: 1 }, { x: 330, duration: flight, ease: "steps(5)", immediateRender: false }, at);
          tl.set($(".shot"), { opacity: 0 }, at + flight);
          tl.fromTo($(".foe"), { filter: "brightness(3)" }, { filter: "brightness(1)", duration: 0.1, ease: "steps(1)", immediateRender: false }, at + flight);
          tl.to($(".life i"), { scaleX: 1 - 0.09 * (round + 1), duration: 0.01 }, at + flight);
          tl.fromTo($(".foe"), { x: 0 }, { x: -70, duration: 0.1, ease: "steps(2)", repeat: 1, yoyo: true, immediateRender: false }, at + flight + 0.08);
          tl.fromTo($(".hero"), { x: 0, rotation: 0 }, { x: -50, rotation: -20, duration: 0.1, ease: "steps(2)", repeat: 1, yoyo: true, immediateRender: false }, at + flight + 0.12);
          tl.to(state, { value, duration: 0.01, onUpdate: () => void (counter && (counter.textContent = String(Math.round(state.value)))) }, at + flight + 0.12);
          shake(tl, panel, at + flight + 0.12, 10);
        }
        // The boss heals: this check is still failing.
        tl.to($(".life i"), { scaleX: 1, duration: 0.4, ease: "steps(6)" }, from + rounds * step + 0.1);
        tl.fromTo($(".log"), { opacity: 0 }, { opacity: 1, duration: 0.01 }, from + 0.1);
      },
    };
  },
});

/** A passing check: the boss flashes, bursts, and the stage is clear. */
export const clear = defineScene<"shell">({
  id: "arcade/clear",
  handles: "shell",
  when: { ok: true },
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build: ({ data }, { seconds, rng }) => ({
    panel: "dark",
    html: `<div class="top"><span class="cmd-line">${letters(data.command)}</span></div>
      <div class="arena" data-layout-ignore><div class="hero">${sprite(HERO, 144)}</div><div class="foe">${sprite(BOSS, 247)}</div></div>
      <div class="burst at-foe" data-layout-ignore>${sparks(rng, 44, "bit")}</div>
      <div class="win">STAGE<br>CLEAR</div>${data.output.at(-1) ? `<div class="log">${text(data.output.at(-1) ?? "")}</div>` : ""}`,
    timeline(tl, $, { panel }) {
      type(tl, $(".cmd-line .ch"), 0.05, seconds * 0.16);
      const hit = seconds * 0.26;
      tl.fromTo($(".foe"), { filter: "brightness(1)" }, { filter: "brightness(3)", duration: 0.05, ease: "steps(1)", repeat: 5, yoyo: true }, hit - 0.3);
      tl.set($(".foe"), { opacity: 0 }, hit);
      explode(tl, $(".bit"), rng, hit);
      shake(tl, panel, hit, 14);
      tl.fromTo($(".hero"), { y: 0 }, { y: -70, duration: 0.2, ease: "steps(4)", repeat: 5, yoyo: true }, hit + 0.2);
      blink(tl, $(".win"), hit + 0.3);
      tl.fromTo($(".log"), { opacity: 0 }, { opacity: 1, duration: 0.01 }, hit + 0.5);
    },
  }),
});

/** Subagents are players in one co-op race, each in their own lane. */
export const coop = defineScene<"agents">({
  id: "arcade/coop",
  handles: "agents",
  level: "quiet",
  seconds: { min: 2, ideal: 4, max: 8 },
  build({ data }, { seconds }) {
    const lanes = data.lanes.slice(0, 5);
    const most = Math.max(1, ...lanes.map((lane) => lane.actions));
    return {
      panel: "dark",
      html: `<div class="lanes">${each(lanes, (lane, index) => `<div class="lane"><span class="who"><b>${index + 1}P</b> ${text(lane.name)}</span><div class="road" data-layout-ignore><i></i><div class="racer">${sprite(HERO, 51)}</div></div></div>`)}</div>`,
      timeline(tl, $) {
        for (const [index, racer] of $(".racer").entries()) {
          const reach = 0.3 + 0.7 * ((lanes[index]?.actions ?? 0) / most);
          const length = seconds * 0.65;
          tl.fromTo(racer, { x: 0 }, { x: 700 * reach, duration: length, ease: `steps(${Math.round(length * 10)})` }, 0.1 + index * 0.06);
          tl.fromTo($(".road i")[index] as HTMLElement, { scaleX: 0 }, { scaleX: reach * 0.94, duration: length, ease: `steps(${Math.round(length * 10)})` }, 0.1 + index * 0.06);
        }
      },
    };
  },
});

/** The end of the game: totals as a high-score table. */
export const highscore = defineScene<"payoff">({
  id: "arcade/highscore",
  handles: "payoff",
  level: "quiet",
  seconds: { min: 2, ideal: 4.5, max: 8 },
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `<div class="scores">${each(data.stats, (stat) => `<div class="line"><span>${text(stat.label)}</span><b class="n">0</b></div>`)}</div>
      <div class="podium" data-layout-ignore><div class="hero">${sprite(HERO, 126)}</div><div class="prize">${sprite(data.ok ? STAR : BOSS, 126)}</div></div><div class="ground" data-layout-ignore></div>`,
    timeline(tl, $) {
      tl.fromTo($(".line"), { opacity: 0, x: 40 }, { opacity: 1, x: 0, duration: 0.12, ease: "steps(3)", stagger: 0.14 }, 0.1);
      for (const [index, element] of $(".n").entries()) roll(tl, element, data.stats[index]?.value ?? 0, 0.15 + index * 0.14, seconds * 0.3);
      tl.fromTo($(".podium .hero"), { y: 0 }, { y: -40, duration: 0.18, ease: "steps(4)", repeat: Math.floor(seconds / 0.3), yoyo: true, repeatDelay: 0.08 }, 0.3);
      tl.fromTo($(".prize"), { y: 0 }, { y: -14, duration: 0.3, ease: "steps(2)", repeat: Math.floor(seconds / 0.4), yoyo: true, repeatDelay: 0.05 }, 0.2);
    },
  }),
});

export const SCENES_CSS = `
.ground{position:absolute;left:-60px;right:-60px;bottom:-44px;height:36px;background:repeating-linear-gradient(90deg,var(--accent-on-dark) 0 36px,var(--dark) 36px 44px)}
.logo{position:absolute;left:0;right:0;top:20px;height:210px;font:700 150px/200px var(--font-display);letter-spacing:-.08em;white-space:nowrap;text-shadow:10px 10px 0 rgba(0,0,0,.55)}
.logo.bad{color:var(--bad-on-dark)}.logo.good{color:var(--good-on-dark)}
.versus{position:absolute;left:40px;right:40px;bottom:-8px;display:flex;justify-content:space-between;align-items:flex-end}
.dialog{position:absolute;left:0;right:0;top:4px;height:396px;border:8px solid var(--on-dark);box-shadow:0 0 0 8px var(--dark),0 0 0 14px var(--on-dark);padding:22px 26px}
.say{height:100%;font:400 50px/1.2 var(--font-display);letter-spacing:-.05em}
.listener{position:absolute;left:0;bottom:-24px}
.got{position:absolute;left:0;top:40px;font:700 200px/180px var(--font-display);letter-spacing:-.08em;color:var(--accent-on-dark)}
.got small{display:block;font:400 48px/70px var(--font-display);letter-spacing:-.05em;color:var(--on-dark)}
.pickup{position:absolute;right:0;top:2px;width:414px;font:500 36px/50px var(--font-code)}
.pickup div{white-space:nowrap}
.track{position:absolute;left:0;right:0;bottom:-8px;height:220px}
.coin{position:absolute;bottom:34px}.runner{position:absolute;left:0;bottom:0}
.query{position:absolute;left:0;top:0;right:0;font:500 44px/64px var(--font-code);white-space:nowrap}
.query b{font:400 40px/64px var(--font-display);color:var(--accent-on-dark)}
.map{position:absolute;left:0;top:88px;display:grid;grid-template-columns:repeat(12,54px);gap:10px}
.map i{height:50px;background:var(--muted-on-dark)}.map .hit{background:var(--accent-on-dark)}
.tally{position:absolute;left:0;bottom:-10px;font:700 72px/76px var(--font-display);letter-spacing:-.06em;white-space:nowrap}
.top{position:absolute;left:0;right:0;top:0;display:flex;justify-content:space-between;font:500 36px/56px var(--font-code);white-space:nowrap}
.top .gain{font:400 36px/56px var(--font-display);color:var(--good-on-dark)}
.well{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;gap:6px}
.brick{font:500 var(--code)/1.36 var(--font-code);white-space:pre;color:var(--dark);width:max-content;max-width:100%;padding:0 6px}
.brick.add{background:var(--good-on-dark)}.brick.del{background:var(--bad-on-dark)}.brick.ctx{background:var(--muted-on-dark)}
.tiles{position:absolute;left:0;top:78px;display:grid;grid-template-columns:repeat(10,1fr);gap:8px;width:100%}
.tiles i{height:74px;border:8px solid;border-color:rgba(255,255,255,.45) rgba(0,0,0,.3) rgba(0,0,0,.3) rgba(255,255,255,.45)}
.tiles .up{background-color:var(--good-on-dark)}.tiles .down{background-color:var(--bad-on-dark)}
.swap{position:absolute;left:0;right:0;top:88px;display:flex;flex-direction:column;gap:14px}
.swap div{font:800 var(--code)/1.4 var(--font-code);white-space:pre-wrap;overflow-wrap:anywhere}
.swap .old{color:var(--bad-on-dark);text-decoration:line-through 6px transparent}.swap .new{color:var(--good-on-dark)}
.item{position:absolute;left:319px;bottom:10px}
.burst{position:absolute;left:382px;bottom:70px}.burst.at-foe{left:600px;bottom:240px}
.bit{position:absolute;width:20px;height:20px}
.life{position:absolute;left:380px;right:0;top:74px;height:30px;border:5px solid var(--on-dark)}
.life i{display:block;height:100%;background:var(--bad-on-dark);transform-origin:0 50%}
.arena{position:absolute;left:0;right:0;top:130px;height:220px;display:flex;justify-content:space-between;align-items:flex-end}
.shot{position:absolute;left:160px;top:120px;width:44px;height:20px;background:var(--accent-on-dark);opacity:0}
.lost{position:absolute;left:0;top:378px;font:400 52px/90px var(--font-display);letter-spacing:-.05em;color:var(--bad-on-dark);white-space:nowrap}
.lost b{font-size:88px}
.log{position:absolute;left:0;bottom:0;font:500 36px/50px var(--font-code);color:var(--muted-on-dark);white-space:nowrap}
.win{position:absolute;right:0;top:120px;text-align:right;font:700 118px/112px var(--font-display);letter-spacing:-.08em;color:var(--good-on-dark)}
.lanes{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:space-between}
.lane .who{display:block;font:400 34px/40px var(--font-display);letter-spacing:-.05em;white-space:nowrap}.lane b{color:var(--accent-on-dark)}
.road{position:relative;height:66px;border-bottom:6px dotted var(--muted-on-dark)}
.road i{position:absolute;left:0;bottom:-6px;width:100%;height:6px;background:var(--good-on-dark);transform-origin:0 50%}
.racer{position:absolute;left:0;bottom:-2px}
.scores{position:absolute;left:0;right:0;top:14px;display:flex;flex-direction:column;gap:6px}
.line{display:flex;justify-content:space-between;align-items:baseline;font:400 40px/78px var(--font-display);letter-spacing:-.05em;white-space:nowrap}
.line b{font:700 66px/78px var(--font-display);color:var(--accent-on-dark)}
.podium{position:absolute;left:0;right:0;bottom:-8px;display:flex;justify-content:space-between;align-items:flex-end}
`;
