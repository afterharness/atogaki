import { defineScene, each, text } from "@ekonte/stage";
import { roll, type } from "./shared.js";
import { letters } from "@ekonte/stage";

const LENS = `<svg class="lens" viewBox="0 0 100 100"><circle cx="42" cy="42" r="28"/><path d="M63 63L90 90"/></svg>`;

/** The query types in and a counter runs up. */
export const counter = defineScene<"search">({
  id: "core/counter",
  handles: "search",
  level: "quiet",
  seconds: { min: 1.5, ideal: 2.5, max: 5 },
  build: ({ data }, { seconds }) => ({
    html: `<div class="query">${LENS}<span data-fit="32">${letters(data.query)}</span></div>
      ${data.hits === null ? "" : `<div class="big hits n">0</div><div class="label hits-label">${data.hits === 1 ? "match" : "matches"}</div>`}`,
    timeline(tl, $) {
      type(tl, $(".ch"), 0.15, seconds * 0.3);
      if (data.hits !== null) roll(tl, $(".n")[0], data.hits, seconds * 0.38, seconds * 0.35);
      tl.fromTo($(".lens"), { rotation: -12 }, { rotation: 10, duration: seconds * 0.9, ease: "sine.inOut" }, 0);
    },
  }),
});

/** A highlighter sweeps down lines of text and catches each match. */
export const highlighter = defineScene<"search">({
  id: "core/highlighter",
  handles: "search",
  level: "standard",
  seconds: { min: 2, ideal: 2.5, max: 5 },
  build({ data }, { seconds, rng }) {
    const word = data.query.length > 15 ? `${data.query.slice(0, 14)}…` : data.query;
    const rows = Array.from({ length: 8 }, (_, index) => ({
      hit: index % 3 === 1 || index === 6,
      before: rng.between(40, 260),
      after: rng.between(80, 260),
    }));
    return {
      html: `<div class="lines">${each(rows, (row) => `<div class="ln"><i style="width:${row.before}px"></i>${row.hit ? `<mark>${text(word)}</mark>` : ""}<i style="width:${row.after}px"></i></div>`)}</div><div class="beam"></div>`,
      timeline(tl, $) {
        const length = seconds * 0.7;
        tl.fromTo($(".beam"), { y: -70 }, { y: 552, duration: length, ease: "none" }, 0.15);
        const rowsAt = $(".ln");
        for (const mark of $("mark")) {
          const index = rowsAt.indexOf(mark.parentElement as HTMLElement);
          const at = 0.15 + (length * (index * 69 + 70)) / 622;
          tl.fromTo(mark, { backgroundSize: "0% 100%" }, { backgroundSize: "100% 100%", duration: 0.22, ease: "power2.out" }, at);
          tl.fromTo(mark, { scale: 1 }, { scale: 1.12, duration: 0.12, repeat: 1, yoyo: true }, at);
        }
      },
    };
  },
});

/** A radar pulse crosses the repo and matching files answer. */
export const radar = defineScene<"search">({
  id: "core/radar",
  handles: "search",
  level: "rich",
  seconds: { min: 2, ideal: 3, max: 5 },
  build({ data }, { seconds, rng }) {
    const dots = Array.from({ length: 70 }, () => {
      const angle = rng.between(0, Math.PI * 2);
      const radius = Math.sqrt(rng()) * 440 + 30;
      return { x: 384 + Math.cos(angle) * radius, y: 240 + Math.sin(angle) * radius * 0.72, radius };
    });
    const hits = Math.min(14, Math.max(3, data.hits ?? 6));
    return {
      panel: "dark",
      html: `<svg class="radar" viewBox="0 0 768 552" style="left:0;top:0;width:768px;height:552px" data-layout-ignore>
        ${each(dots, (dot, index) => `<circle class="${index < hits ? "hit" : "dot"}" cx="${dot.x}" cy="${dot.y}" r="${index < hits ? 13 : 7}"/>`)}
        ${each([0, 1, 2], () => `<ellipse class="wave" cx="384" cy="240" rx="480" ry="345"/>`)}</svg>
        <div class="query float">${LENS}<span data-fit="32">${text(data.query)}</span></div>
        ${data.hits === null ? "" : `<div class="count lit"><span class="n">0</span> ${data.hits === 1 ? "hit" : "hits"}</div>`}`,
      timeline(tl, $) {
        const sweep = Math.min(1.1, seconds * 0.4);
        for (const [index, wave] of $(".wave").entries()) {
          tl.fromTo(wave, { scale: 0, opacity: 1, transformOrigin: "50% 50%" }, { scale: 1.15, opacity: 0, duration: sweep, ease: "power1.out" }, 0.1 + index * seconds * 0.27);
        }
        for (const [index, dot] of $(".hit").entries()) {
          const spot = dots[index] as (typeof dots)[number];
          const at = 0.1 + (index % 3) * seconds * 0.27 + (spot.radius / 520) * sweep * 0.7;
          tl.fromTo(dot, { scale: 0.55, transformOrigin: "50% 50%" }, { scale: 1.9, duration: 0.12, ease: "power2.out" }, at);
          tl.set(dot, { fill: "var(--accent-on-dark)" }, at);
          tl.to(dot, { scale: 1.1, duration: 0.3 }, at + 0.12);
        }
        if (data.hits !== null) roll(tl, $(".n")[0], data.hits, 0.3, seconds * 0.65);
      },
    };
  },
});

export const SEARCH_CSS = `
.query{position:absolute;left:0;top:10px;width:100%;height:104px;border:5px solid currentColor;border-radius:52px;display:flex;align-items:center;padding:0 40px 0 100px;font:500 42px/1 var(--font-code);white-space:nowrap}
.query span{flex:1;min-width:0;overflow:hidden;line-height:1.3}
.query .word{white-space:nowrap}
.query.float{background:var(--dark);color:var(--on-dark)}
.lens{left:28px;top:20px;width:56px;height:56px}
.lens *{fill:none;stroke:var(--accent);stroke-width:12;stroke-linecap:round}
.dark .lens *{stroke:var(--accent-on-dark)}
.hits{position:absolute;left:0;top:190px}
.hits-label{position:absolute;left:8px;top:400px;font-size:52px}
.lines{position:absolute;inset:0}
.ln{height:69px;display:flex;align-items:center;gap:16px}
.ln i{height:16px;border-radius:8px;background:var(--muted);opacity:.35;flex:none}
.ln mark{font:500 38px/54px var(--font-code);color:var(--ink);padding:0 10px;background:linear-gradient(color-mix(in srgb,var(--accent) 32%,transparent),color-mix(in srgb,var(--accent) 32%,transparent)) no-repeat 0 0}
.beam{position:absolute;left:-48px;right:-120px;top:0;height:60px;background:var(--accent);opacity:.16}
.dot{fill:var(--muted-on-dark);opacity:.35}.hit{fill:var(--muted-on-dark)}
.wave{fill:none;stroke:var(--accent-on-dark);stroke-width:5}
`;
