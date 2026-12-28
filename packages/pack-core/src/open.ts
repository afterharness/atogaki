import { defineScene, each, text } from "@ekonte/stage";
import { shake } from "./shared.js";

/** The hook word lands like a rubber stamp. Already readable on frame one. */
export const stamp = defineScene<"open">({
  id: "core/stamp",
  handles: "open",
  level: "quiet",
  seconds: { min: 1.5, ideal: 2.5, max: 4 },
  build: ({ data }) => ({
    html: `<div class="stamp open-stamp ${data.tone}" data-fit="60" style="left:14px;top:150px;width:740px;height:230px;font-size:172px;text-align:center">${text(data.stamp)}</div>`,
    timeline(tl, $, { panel }) {
      tl.fromTo($(".stamp"), { scale: 1.16, rotation: -2 }, { scale: 0.96, rotation: -7, duration: 0.22, ease: "power4.in" }, 0.12);
      shake(tl, panel, 0.34, 18);
      tl.to($(".stamp"), { scale: 1, rotation: -6, duration: 2, ease: "power2.out" }, 0.36);
    },
  }),
});

/** Counts the attempts as pencil crosses, then ticks the one that worked. */
export const tally = defineScene<"open">({
  id: "core/tally",
  handles: "open",
  when: { stamp: "FAILED" },
  level: "standard",
  seconds: { min: 2, ideal: 3, max: 4 },
  build({ data }, { rng, seconds }) {
    const tries = Math.min(12, Number(/^\d+/.exec(data.line)?.[0] ?? 1));
    const works = !data.line.includes("Still");
    const total = tries + (works ? 1 : 0);
    const columns = total <= 4 ? total : Math.ceil(total / 2);
    const size = Math.min(170, 740 / columns - 20);
    const marks = Array.from({ length: total }, (_, index) => index);
    const mark = (index: number) => {
      const x = (index % columns) * (size + 20);
      const y = 230 + Math.floor(index / columns) * (size + 12);
      const wobble = () => rng.between(-5, 5);
      const cross = `M${12 + wobble()} ${12 + wobble()}L${88 + wobble()} ${88 + wobble()}M${88 + wobble()} ${12 + wobble()}L${12 + wobble()} ${88 + wobble()}`;
      const good = works && index === total - 1;
      return `<svg class="mark ${good ? "tick" : "cross"}" viewBox="0 0 100 100" style="left:${x}px;top:${y}px;width:${size}px;height:${size}px"><path pathLength="100" d="${good ? "M8 55L38 86L94 14" : cross}"/></svg>`;
    };
    return {
      html: `<div class="stamp open-stamp bad" data-fit="60" style="left:0;top:14px;width:600px;height:170px;font-size:128px;text-align:center">${text(data.stamp)}</div>${each(marks, mark)}`,
      timeline(tl, $, { panel }) {
        const step = Math.min(0.24, (seconds * 0.55) / total);
        tl.fromTo($(".stamp"), { scale: 1.06, rotation: -1 }, { scale: 1, rotation: -3, duration: 0.18, ease: "power4.in" }, 0.05);
        for (const [index, path] of $(".mark path").entries()) {
          const good = works && index === total - 1;
          const at = 0.3 + index * step + (good ? 0.25 : 0);
          tl.fromTo(path, { strokeDashoffset: 102 }, { strokeDashoffset: 0, duration: good ? 0.3 : 0.16, ease: "power2.out" }, at);
          if (!good) shake(tl, panel, at + 0.08, 7);
        }
      },
    };
  },
});

export const OPEN_CSS = `
.open-stamp{transform:rotate(-2deg)}
.mark path{fill:none;stroke-width:14;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:101 200}
.mark.cross path{stroke:var(--bad)}.mark.tick path{stroke:var(--good)}
.dark .mark.cross path{stroke:var(--bad-on-dark)}.dark .mark.tick path{stroke:var(--good-on-dark)}
`;
