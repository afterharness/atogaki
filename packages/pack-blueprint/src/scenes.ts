import { codeSize, defineScene, each, letters, plural, roll, shake, shortPath, text, type } from "@ekonte/stage";
import { beam, cloud, dimension, draw, drawing, notes, stroke } from "./draw.js";

const fileName = (path: string) => path.split("/").at(-1) ?? path;

/** The hook word, drafted: guide lines first, then the letters and their size. */
export const titleblock = defineScene<"open">({
  id: "blueprint/titleblock",
  handles: "open",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 5 },
  build: ({ data }, { seconds }) => ({
    html: `${drawing(stroke("M0 120H764") + stroke("M0 400H764") + stroke("M40 60V470") + stroke("M724 60V470") + dimension(40, 500, 724, 500, "warm") + stroke("M40 260H724", "dash"))}
      <div class="hook ${data.tone}" data-fit="80">${text(data.stamp)}</div>`,
    timeline(tl, $) {
      draw(tl, $(".pen"), 0, seconds * 0.6, 0.6);
      tl.fromTo($(".hook"), { scale: 1.05 }, { scale: 1, duration: seconds * 0.8, ease: "power2.out" }, 0);
    },
  }),
});

/** The ask as a written brief on ruled lines, key words underlined twice. */
export const brief = defineScene<"prompt">({
  id: "blueprint/brief",
  handles: "prompt",
  level: "quiet",
  seconds: { min: 2, ideal: 4, max: 8 },
  build({ data }, { seconds }) {
    const keys = new Set(data.keywords.map((word) => word.toLowerCase()));
    const words = data.text.split(/(\s+)/);
    const plain = (word: string) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    return {
      html: `${drawing(stroke("M0 10V542") + stroke("M14 10V542"))}<div class="brief" data-fit="40">${each(words, (word) => (/^\s*$/.test(word) ? word : `<span class="w ${keys.has(plain(word)) ? "key" : ""}">${text(word)}</span>`))}</div>`,
      timeline(tl, $) {
        const all = $(".w");
        draw(tl, $(".pen"), 0, 0.5);
        tl.fromTo(all, { opacity: 0 }, { opacity: 1, duration: 0.12, stagger: (seconds * 0.42) / Math.max(1, all.length) }, 0.15);
        tl.fromTo($(".key"), { "--line": "0%" }, { "--line": "100%", duration: 0.35, stagger: 0.18, ease: "power2.inOut" }, seconds * 0.55);
      },
    };
  },
});

/** Files as sheets of a drawing set, laid out and connected. */
export const survey = defineScene<"read">({
  id: "blueprint/survey",
  handles: "read",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build({ data }, { seconds }) {
    const files = data.paths.slice(0, 6);
    const spot = (index: number) => ({ x: (index % 2) * 396, y: Math.floor(index / 2) * 134 + 2 });
    const plan = (index: number) => {
      const { x, y } = spot(index);
      return stroke(`M${x + 2} ${y}h330l34 34v72H${x + 2}zM${x + 332} ${y}v34h34`);
    };
    const link = files.slice(1).map((_, index) => {
      const from = spot(index);
      const to = spot(index + 1);
      return stroke(index % 2 === 0 ? `M${from.x + 368} ${from.y + 53}H${to.x}` : `M${from.x + 40} ${from.y + 106}L${to.x + 326} ${to.y}`, "dash");
    });
    return {
      html: `${drawing(each(files, (_, index) => plan(index)) + link.join(""))}${each(files, (path, index) => `<div class="plan" style="left:${spot(index).x + 20}px;top:${spot(index).y + 36}px">${text(shortPath(fileName(path), 17))}</div>`)}
        <div class="sum"><b class="n">0</b> ${plural(data.total, "file").replace(/^\S+ /, "")}</div>`,
      timeline(tl, $) {
        draw(tl, $(".pen"), 0.05, seconds * 0.6);
        tl.fromTo($(".plan"), { opacity: 0 }, { opacity: 1, duration: 0.15, stagger: (seconds * 0.35) / Math.max(1, files.length) }, 0.2);
        roll(tl, $(".n")[0], data.total, 0.1, seconds * 0.6);
      },
    };
  },
});

/** A compass sweeps out circles and marks each match with a cross. */
export const compass = defineScene<"search">({
  id: "blueprint/compass",
  handles: "search",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build({ data }, { seconds, rng }) {
    const center = { x: 540, y: 310 };
    const hits = Array.from({ length: Math.min(12, data.hits ?? 3) }, () => {
      const angle = rng.between(0, Math.PI * 2);
      const reach = rng.between(50, 195);
      return { x: center.x + Math.cos(angle) * reach, y: center.y + Math.sin(angle) * reach, turn: (angle + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2) };
    });
    const circle = (r: number) => stroke(`M${center.x} ${center.y - r}a${r} ${r} 0 1 1 -.1 0`);
    return {
      html: `${drawing(`${circle(210)}${circle(130)}${stroke(`M${center.x - 232} ${center.y}H${center.x + 220}M${center.x} ${center.y - 232}V${center.y + 232}`, "dash")}<path class="arm" d="M${center.x} ${center.y}V${center.y - 210}"/>${each(hits, (hit) => `<path class="cross" d="M${hit.x - 13} ${hit.y - 13}l26 26m0 -26l-26 26"/>`)}`)}
        <div class="find" data-fit="36">${letters(data.query)}</div>${data.hits === null ? "" : `<div class="sum"><b class="n">0</b> ${data.hits === 1 ? "match" : "matches"}</div>`}`,
      timeline(tl, $) {
        const from = seconds * 0.15;
        const sweep = seconds * 0.55;
        type(tl, $(".find .ch"), 0.05, seconds * 0.18);
        draw(tl, $(".pen"), from, sweep, 0.9);
        tl.fromTo($(".arm"), { rotation: 0 }, { rotation: 360, svgOrigin: `${center.x} ${center.y}`, duration: sweep, ease: "power1.inOut" }, from);
        for (const [index, cross] of $(".cross").entries()) {
          tl.fromTo(cross, { scale: 0, transformOrigin: "50% 50%" }, { scale: 1, duration: 0.2, ease: "back.out(3)" }, from + sweep * (0.1 + 0.8 * ((hits[index]?.turn ?? 0) / (Math.PI * 2))));
        }
        roll(tl, $(".n")[0], data.hits ?? 0, from, sweep);
      },
    };
  },
});

/** Changed lines wiped in along a rule, measured like any other part. */
export const draft = defineScene<"edit">({
  id: "blueprint/draft",
  handles: "edit",
  level: "quiet",
  seconds: { min: 1.5, ideal: 4, max: 9 },
  needs: ["hunks"],
  build({ data }, { seconds }) {
    const lines = data.lines.slice(0, 8);
    return {
      html: `<div class="part"><span>${text(shortPath(data.path, 22))}</span><span><b class="plus">+${data.added}</b>${data.removed ? ` <b class="minus">−${data.removed}</b>` : ""}</span></div>
        <div class="code-lines" style="${codeSize(lines, 440)}">${each(lines, (line) => `<div class="cl ${line.op === "+" ? "add" : line.op === "-" ? "del" : ""}">${text(line.text) || "&nbsp;"}</div>`)}</div>${drawing(stroke("M0 66H764") + '<path class="rule" d="M0 80V552"/>')}`,
      timeline(tl, $) {
        const rows = $(".cl");
        const step = (seconds * 0.6) / rows.length;
        draw(tl, $(".pen"), 0, 0.4);
        for (const [index, row] of rows.entries()) {
          const at = 0.15 + index * step;
          tl.fromTo(row, { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: step * 0.9, ease: "none" }, at);
          tl.fromTo($(".rule"), { x: 0 }, { x: 764, duration: step * 0.9, ease: "none", immediateRender: false }, at);
        }
        tl.to($(".rule"), { opacity: 0, duration: 0.1 }, 0.15 + rows.length * step);
      },
    };
  },
});

/** For edits without visible lines: a part drawn to the size of the change. */
export const part = defineScene<"edit">({
  id: "blueprint/part",
  handles: "edit",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 9 },
  build({ data }, { seconds }) {
    const total = Math.max(1, data.added + data.removed);
    const width = 150 + 470 * Math.min(1, Math.log10(total) / 3.5);
    const cut = (data.removed / total) * width;
    const hatch = Array.from({ length: Math.floor((width - cut) / 22) }, (_, index) => `M${70 + index * 22} 340l${Math.min(60, width - cut - index * 22)} -${Math.min(60, width - cut - index * 22) * 3}`).join("");
    return {
      html: `<div class="part"><span>${text(shortPath(data.path, 32))}</span></div>
        ${drawing(`${stroke("M0 66H764")}${stroke(`M70 160h${width}v180h-${width}z`)}${stroke(hatch, "good thin")}${cut > 8 ? stroke(`M${70 + width - cut} 160V340`, "bad") : ""}${dimension(70, 390, 70 + width, 390, "warm")}`)}
        <div class="sum"><b class="plus">+${data.added}</b>${data.removed ? ` <b class="minus">−${data.removed}</b>` : ""}</div>`,
      timeline(tl, $) {
        draw(tl, $(".pen"), 0.05, seconds * 0.65);
        tl.fromTo($(".sum"), { opacity: 0 }, { opacity: 1, duration: 0.2 }, seconds * 0.45);
      },
    };
  },
});

/** The fix as a revision: struck out, redrawn, and circled with a cloud. */
export const revision = defineScene<"edit">({
  id: "blueprint/revision",
  handles: "edit",
  when: { fix: true },
  level: "quiet",
  seconds: { min: 2.5, ideal: 5, max: 9 },
  needs: ["hunks"],
  build({ data }, { seconds }) {
    const before = data.lines.filter((line) => line.op === "-").slice(0, 2).map((line) => line.text.trim());
    const after = data.lines.filter((line) => line.op === "+").slice(0, before.length > 0 ? 3 : 5).map((line) => line.text.trim());
    return {
      html: `<div class="part"><span>${text(shortPath(data.path, 22))}</span><span class="rev">REVISION</span></div>${drawing(stroke("M0 66H764") + cloud(14, before.length > 0 ? 286 : 100, 736, before.length > 0 ? 240 : 420, "warm around"))}
        <div class="change ${before.length > 0 ? "" : "only"}" style="${codeSize([...before, ...after].map((line) => ({ text: `${line}   ` })), 300, 56)}"><div class="was">${each(before, (line) => `<div class="old"><span>${text(line)}</span></div>`)}</div><div class="now">${each(after, (line) => `<div class="new">${letters(line) || "&nbsp;"}</div>`)}</div></div>`,
      timeline(tl, $) {
        draw(tl, $(".pen:not(.around)"), 0, 0.4);
        const start = before.length > 0 ? seconds * 0.38 : seconds * 0.12;
        tl.fromTo($(".old span"), { "--cut": "0%" }, { "--cut": "100%", duration: seconds * 0.14, stagger: seconds * 0.08, ease: "power2.inOut" }, seconds * 0.12);
        type(tl, $(".new .ch"), start, seconds * 0.28);
        draw(tl, $(".around"), start + seconds * 0.26, seconds * 0.25);
      },
    };
  },
});

/** A failing check is a load test: the beam sags with every try, then snaps. */
export const stress = defineScene<"shell">({
  id: "blueprint/stress",
  handles: "shell",
  when: { ok: false },
  level: "quiet",
  seconds: { min: 1.5, ideal: 4, max: 8 },
  build({ data }, { seconds }) {
    const tries = Math.max(1, data.tries);
    const rounds = Math.min(6, tries);
    return {
      panel: "dark",
      html: `<div class="part"><span class="cmd">${letters(data.command)}</span></div>
        ${drawing(`${stroke("M0 66H764")}${stroke("M70 240l-34 60h68zM694 240l-34 60h68z")}${stroke("M20 306H120M644 306H744")}<path class="beam" d="${beam(0)}"/><g class="broken"><path d="M70 236L372 318l-22 14l30 12"/><path d="M694 236L396 318l18 16l-24 10"/></g><g class="load"><path d="M382 88V214m-20 -28l20 28l20 -28"/></g>`)}
        <div class="sum bad">Try <b class="n">1</b></div>${notes(data.output.slice(0, 1))}`,
      timeline(tl, $, { panel }) {
        type(tl, $(".cmd .ch"), 0.05, seconds * 0.14);
        draw(tl, $(".pen"), 0, 0.5);
        const from = seconds * 0.18;
        const step = (seconds * 0.46) / rounds;
        const state = { sag: 0, value: 1 };
        const line = $(".beam")[0];
        const count = $(".n")[0];
        const show = () => {
          line?.setAttribute("d", beam(state.sag));
          if (count) count.textContent = String(Math.round(state.value));
        };
        for (let round = 0; round < rounds; round++) {
          const at = from + round * step;
          const sag = 14 + (46 * (round + 1)) / rounds;
          const value = round === rounds - 1 ? tries : Math.ceil(((round + 1) * tries) / rounds);
          tl.fromTo($(".load"), { y: -40 }, { y: sag * 0.9, duration: step * 0.4, ease: "power3.in", immediateRender: false }, at);
          tl.to(state, { sag, value, duration: step * 0.25, ease: "power2.out", onUpdate: show }, at + step * 0.25);
          if (round < rounds - 1) tl.to(state, { sag: sag * 0.6, duration: step * 0.3, onUpdate: show }, at + step * 0.6);
          shake(tl, panel, at + step * 0.4, 5 + 6 * (round / rounds));
        }
        const snap = from + (rounds - 1) * step + step * 0.55;
        tl.set($(".beam"), { opacity: 0 }, snap);
        tl.set($(".broken"), { opacity: 1 }, snap);
        tl.fromTo($(".broken path")[0] as HTMLElement, { rotation: 0 }, { rotation: 7, svgOrigin: "70 236", duration: 0.35, ease: "bounce.out" }, snap);
        tl.fromTo($(".broken path")[1] as HTMLElement, { rotation: 0 }, { rotation: -7, svgOrigin: "694 236", duration: 0.35, ease: "bounce.out" }, snap);
        shake(tl, panel, snap, 16);
        tl.fromTo($(".log"), { opacity: 0 }, { opacity: 1, duration: 0.15 }, from + 0.1);
      },
    };
  },
});

/** A passing check: the same load, and the beam holds. */
export const holds = defineScene<"shell">({
  id: "blueprint/holds",
  handles: "shell",
  when: { ok: true },
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `<div class="part"><span class="cmd">${letters(data.command)}</span></div>
      ${drawing(`${stroke("M0 66H764")}${stroke("M70 240l-34 60h68zM694 240l-34 60h68z")}${stroke("M20 306H120M644 306H744")}<path class="beam good" d="${beam(0)}"/><g class="load"><path d="M382 88V214m-20 -28l20 28l20 -28"/></g>${dimension(70, 340, 694, 340, "warm late")}`)}
      <div class="sum good">Holds</div>${notes(data.output.slice(-1))}`,
    timeline(tl, $) {
      type(tl, $(".cmd .ch"), 0.05, seconds * 0.16);
      draw(tl, $(".pen:not(.late)"), 0, 0.5);
      const at = seconds * 0.24;
      const state = { sag: 0 };
      const show = () => $(".beam")[0]?.setAttribute("d", beam(state.sag));
      tl.fromTo($(".load"), { y: -40 }, { y: 8, duration: 0.25, ease: "power3.in" }, at);
      tl.to(state, { sag: 9, duration: 0.08, onUpdate: show }, at + 0.22);
      tl.to(state, { sag: 0, duration: 0.7, ease: "elastic.out(1,.3)", onUpdate: show }, at + 0.3);
      tl.to($(".load"), { y: 0, duration: 0.3 }, at + 0.3);
      draw(tl, $(".late"), at + 0.5, 0.4);
      tl.fromTo($(".sum"), { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.25, ease: "power3.out" }, at + 0.45);
      tl.fromTo($(".log"), { opacity: 0 }, { opacity: 1, duration: 0.15 }, at + 0.6);
    },
  }),
});

/** Subagents as storeys of one building, each as wide as the work it did. */
export const storeys = defineScene<"agents">({
  id: "blueprint/storeys",
  handles: "agents",
  level: "quiet",
  seconds: { min: 2, ideal: 4, max: 8 },
  build({ data }, { seconds }) {
    const lanes = data.lanes.slice(0, 5);
    const most = Math.max(1, ...lanes.map((lane) => lane.actions));
    const height = 530 / lanes.length;
    const width = (actions: number) => 420 + 340 * (actions / most);
    const floor = (actions: number, index: number) => {
      const w = width(actions);
      const y = 540 - (index + 1) * height;
      const windows = Array.from({ length: Math.max(0, Math.floor((w - 400) / 48)) }, (_, at) => `M${412 + at * 48} ${y + height * 0.28}h28v${height * 0.44}h-28z`).join("");
      return stroke(`M2 ${y}h${w - 4}v${height}H2z`) + (windows ? stroke(windows, "warm thin") : "");
    };
    return {
      html: `${drawing(each(lanes, (lane, index) => floor(lane.actions, index)) + stroke("M-30 542H794", "heavy"))}${each(lanes, (lane, index) => `<div class="storey" style="top:${540 - (index + 1) * height}px;height:${height}px">${text(lane.name)}</div>`)}`,
      timeline(tl, $) {
        const names = $(".storey");
        draw(tl, $(".pen"), 0.05, seconds * 0.65, 0.35);
        tl.fromTo(names, { opacity: 0, x: -20 }, { opacity: 1, x: 0, duration: 0.2, stagger: (seconds * 0.45) / names.length }, 0.2);
      },
    };
  },
});

/** The finished building: every changed file is a tower, sized by its change. */
export const elevation = defineScene<"payoff">({
  id: "blueprint/elevation",
  handles: "payoff",
  level: "quiet",
  seconds: { min: 2, ideal: 4.5, max: 8 },
  build({ data }, { seconds, rng }) {
    const files = rng.shuffle(data.files.slice(0, 16));
    const most = Math.max(1, ...files.map((file) => file.added + file.removed));
    const w = 764 / Math.max(6, files.length);
    const towers = files.map((file, index) => {
      const h = 50 + 210 * Math.sqrt((file.added + file.removed) / most);
      const x = (764 - files.length * w) / 2 + index * w;
      const floors = Array.from({ length: Math.floor(h / 30) - 1 }, (_, at) => `M${x + w * 0.25} ${300 - (at + 1) * 30}h${w * 0.4}`).join("");
      return stroke(`M${x + 3} 300v-${h}h${w - 6}v${h}`, file.removed > file.added ? "bad" : "") + (floors ? stroke(floors, "warm thin") : "");
    });
    return {
      html: `${drawing(towers.join("") + stroke("M-40 302H804", "heavy"))}<div class="stats">${each(data.stats, (stat) => `<div><b class="n">0</b><span>${text(stat.label)}</span></div>`)}</div>`,
      timeline(tl, $) {
        draw(tl, $(".pen"), 0.05, seconds * 0.5, 0.75);
        tl.fromTo($(".stats div"), { opacity: 0 }, { opacity: 1, duration: 0.2, stagger: 0.1 }, 0.1);
        for (const [index, element] of $(".n").entries()) roll(tl, element, data.stats[index]?.value ?? 0, 0.1 + index * 0.1, seconds * 0.35);
      },
    };
  },
});

export const SCENES_CSS = `
.ink{position:absolute;left:0;top:0;overflow:visible}
.ink path{fill:none;stroke:var(--ink);stroke-width:4;stroke-linejoin:round}
.dark .ink path{stroke:var(--on-dark)}
.ink .pen{stroke-dasharray:100.5 200}
.ink .dash{opacity:.45;stroke-width:3}
.ink .thin{stroke-width:3}.ink .heavy{stroke-width:9}
.ink .warm,.dark .ink .warm{stroke:var(--accent)}
.ink .good,.dark .ink .good{stroke:var(--good-on-dark)}.ink .bad,.dark .ink .bad{stroke:var(--bad-on-dark)}
.hook{position:absolute;left:40px;top:120px;width:684px;height:280px;font:700 300px/280px var(--font-display);text-align:center;white-space:nowrap}
.hook.bad{color:var(--bad)}.hook.good{color:var(--good)}
.brief{position:absolute;left:44px;right:0;top:22px;bottom:0;font:600 86px/1.16 var(--font-body)}
.key{color:var(--accent);position:relative}.key::after{content:"";position:absolute;left:0;bottom:-.02em;height:6px;width:var(--line,0%);background:var(--accent)}
.plan{position:absolute;font:500 32px/50px var(--font-code);white-space:nowrap}
.sum{position:absolute;left:0;bottom:-6px;font:700 64px/110px var(--font-display);white-space:nowrap}
.sum b{font-size:118px}
.sum.bad{color:var(--bad-on-dark)}.sum.good{color:var(--good-on-dark);font-size:118px}
.plus{color:var(--good)}.minus{color:var(--bad)}
.find{position:absolute;left:0;top:0;width:560px;height:66px;font:500 46px/64px var(--font-code);white-space:nowrap}
.arm{stroke:var(--accent)!important}.cross{stroke:var(--accent)!important;stroke-width:7!important}
.part{position:absolute;left:0;right:0;top:4px;display:flex;justify-content:space-between;font:500 36px/56px var(--font-code);white-space:nowrap}
.rev{font:700 40px/56px var(--font-display);letter-spacing:.06em;color:var(--accent)}
.code-lines{position:absolute;left:0;top:92px}
.cl{font:500 var(--code)/1.4 var(--font-code);white-space:pre;color:var(--muted);width:max-content}
.cl.add{color:var(--good)}.cl.del{color:var(--bad)}
.rule{stroke:var(--accent)!important}
.was,.now{position:absolute;left:40px;right:30px;display:flex;flex-direction:column;justify-content:center}
.was{top:84px;height:180px}.now{top:286px;height:240px}.only .now{top:100px;height:420px}
.change div{white-space:pre-wrap;overflow-wrap:anywhere}
.old,.new{font:500 var(--code)/1.45 var(--font-code)}
.old{color:var(--bad)}.old span{position:relative;display:inline-block}
.old span::after{content:"";position:absolute;left:-6px;top:50%;height:6px;width:var(--cut,0%);background:currentColor}
.new{font-weight:800;color:var(--good)}
.broken{opacity:0}
.beam,.broken path{stroke-width:14!important}.load path{stroke:var(--accent)!important;stroke-width:9}
.log{position:absolute;right:0;bottom:4px;width:auto;max-width:764px;font:500 36px/50px var(--font-code);color:var(--muted-on-dark);white-space:nowrap}
.sum~.log{left:0;right:auto;bottom:112px}
.storey{position:absolute;left:24px;display:flex;align-items:center;font:600 46px/1 var(--font-body);white-space:nowrap}
.stats{position:absolute;left:0;right:0;top:322px;bottom:0;display:grid;grid-template-columns:1fr 1fr;align-content:space-between;gap:0 40px}
.stats div{display:flex;align-items:baseline;gap:14px;white-space:nowrap}
.stats b{font:700 104px/110px var(--font-display)}.stats span{font:600 38px/1 var(--font-body);color:var(--muted)}
`;
