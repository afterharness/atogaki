import { defineScene, each, text } from "@ekonte/stage";
import { roll } from "./shared.js";

/** Name tags drop in, one per agent. */
export const tags = defineScene<"agents">({
  id: "core/tags",
  handles: "agents",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build: ({ data }, { seconds, rng }) => ({
    html: `<div class="tags">${each(data.lanes, (lane) => `<div class="tag" style="rotate:${rng.between(-3, 3).toFixed(1)}deg">${text(lane.name)}</div>`)}</div>`,
    timeline(tl, $) {
      tl.fromTo($(".tag"), { y: -500 }, { y: 0, duration: 0.4, stagger: Math.min(0.2, (seconds * 0.5) / data.lanes.length), ease: "bounce.out" }, 0.1);
    },
  }),
});

const laneRows = (lanes: { name: string; actions: number }[]) =>
  each(lanes, (lane) => `<div class="lane"><span>${text(lane.name)}</span><div class="track"><i></i></div></div>`);

/** The view splits into lanes and each agent fills its own. */
export const lanes = defineScene<"agents">({
  id: "core/lanes",
  handles: "agents",
  level: "standard",
  seconds: { min: 2, ideal: 4, max: 8 },
  build: ({ data }, { seconds }) => ({
    html: `<div class="lanes">${laneRows(data.lanes.slice(0, 5))}</div>`,
    timeline(tl, $) {
      const most = Math.max(1, ...data.lanes.map((lane) => lane.actions));
      tl.fromTo($(".lane"), { x: -800 }, { x: 0, duration: 0.35, stagger: 0.07, ease: "power4.out" }, 0.05);
      for (const [index, bar] of $(".track i").entries()) {
        const share = Math.max(0.12, (data.lanes[index]?.actions ?? 0) / most);
        tl.fromTo(bar, { scaleX: 0 }, { scaleX: share, duration: seconds * 0.55, ease: "power1.inOut" }, 0.45 + index * 0.06);
      }
    },
  }),
});

/** Agents race along their lanes, then merge into one result. */
export const race = defineScene<"agents">({
  id: "core/race",
  handles: "agents",
  level: "rich",
  seconds: { min: 3, ideal: 4.5, max: 8 },
  build({ data }, { seconds, rng }) {
    const runners = data.lanes.slice(0, 6);
    const gap = 440 / runners.length;
    const y = (index: number) => 40 + gap * index + gap / 2;
    return {
      panel: "dark",
      html: `<svg viewBox="0 0 768 552" style="left:0;top:0;width:768px;height:552px" data-layout-ignore>${each(runners, (_, index) => `<path class="course" pathLength="100" d="M0 ${y(index)}H470C600 ${y(index)} 590 262 690 262"/>`)}
        ${each(runners, (_, index) => `<circle class="runner" cx="0" cy="${y(index)}" r="17"/>`)}<circle class="goal" cx="700" cy="262" r="46"/></svg>
        ${each(runners, (lane, index) => `<div class="runner-name" style="top:${y(index) - 50}px">${text(lane.name)}</div>`)}
        <div class="count lit"><span class="n">0</span> actions</div>`,
      timeline(tl, $) {
        for (const [index, path] of $(".course").entries()) {
          const length = seconds * rng.between(0.42, 0.62);
          const runner = $(".runner")[index] as HTMLElement;
          tl.fromTo(path, { strokeDashoffset: 101 }, { strokeDashoffset: 0, duration: length, ease: "power1.inOut" }, 0.15);
          const curve = path as unknown as SVGPathElement;
          const total = curve.getTotalLength();
          const at = { p: 0 };
          const follow = () => {
            const point = curve.getPointAtLength(total * at.p);
            runner.setAttribute("cx", String(point.x));
            runner.setAttribute("cy", String(point.y));
          };
          tl.to(at, { p: 1, duration: length, ease: "power1.inOut", onUpdate: follow }, 0.15);
          tl.fromTo($(".goal"), { scale: 0.5 + index * 0.1, transformOrigin: "50% 50%" }, { scale: 0.65 + index * 0.1, duration: 0.15, ease: "back.out(3)", immediateRender: index === 0 }, 0.15 + length);
        }
        roll(tl, $(".n")[0], runners.reduce((sum, lane) => sum + lane.actions, 0), 0.2, seconds * 0.6);
      },
    };
  },
});

export const AGENTS_CSS = `
.tags{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:16px}
.tag{font:600 50px/74px var(--font-body);padding:0 30px;border:5px solid var(--ink);background:var(--light);border-radius:12px;white-space:nowrap}
.lanes{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:space-evenly}
.lane span{display:block;font:600 36px/50px var(--font-body);white-space:nowrap}
.track{height:34px;border:4px solid var(--ink);border-radius:8px}
.track i{display:block;height:100%;background:var(--accent);transform-origin:0 50%}
.course{fill:none;stroke:var(--accent-on-dark);stroke-width:6;stroke-dasharray:101 200}
.runner{fill:var(--on-dark)}.goal{fill:var(--good-on-dark)}
.runner-name{position:absolute;left:0;font:600 30px/40px var(--font-body);color:var(--on-dark);white-space:nowrap}
`;
