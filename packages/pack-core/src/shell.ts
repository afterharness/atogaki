import { defineScene, each, letters, text } from "@ekonte/stage";
import { shake, type } from "./shared.js";

const command = (value: string) => `<div class="cmd"><b>$</b> ${letters(value)}</div>`;
const output = (lines: string[]) => `<div class="out">${each(lines, (line) => `<div class="o">${text(line)}</div>`)}</div>`;

/** The command types in, then its result appears. */
export const plain = defineScene<"shell">({
  id: "core/plain",
  handles: "shell",
  level: "quiet",
  seconds: { min: 1.5, ideal: 2.5, max: 8 },
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `${command(data.command)}<div class="result ${data.ok ? "good" : "bad"}">${data.ok ? "Passed" : data.exit === null ? "Failed" : `Exit ${data.exit}`}</div>${output(data.output.slice(0, 5))}`,
    timeline(tl, $) {
      type(tl, $(".cmd .ch"), 0.1, seconds * 0.28);
      tl.fromTo($(".result"), { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.2, ease: "power3.out" }, seconds * 0.42);
      tl.fromTo($(".o"), { opacity: 0 }, { opacity: 1, duration: 0.05, stagger: 0.07 }, seconds * 0.5);
    },
  }),
});

/** Output scrolls by and a verdict is stamped across it. */
export const verdict = defineScene<"shell">({
  id: "core/verdict",
  handles: "shell",
  level: "standard",
  seconds: { min: 2, ideal: 3, max: 8 },
  needs: ["output"],
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `${command(data.command)}${output(data.output.slice(0, 7))}<div class="stamp verdict ${data.ok ? "good" : "bad"}" data-layout-allow-occlusion data-layout-allow-overlap>${data.ok ? "PASSED" : "FAILED"}</div>`,
    timeline(tl, $, { panel }) {
      type(tl, $(".cmd .ch"), 0.05, seconds * 0.2);
      tl.fromTo($(".o"), { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.12, stagger: Math.min(0.12, (seconds * 0.28) / data.output.length) }, seconds * 0.24);
      const land = seconds * 0.6;
      tl.fromTo($(".verdict"), { opacity: 0, scale: 2.4, rotation: 6 }, { opacity: 1, scale: 1, rotation: -8, duration: 0.2, ease: "power4.in" }, land);
      tl.to($(".o"), { opacity: 0.3, duration: 0.2 }, land + 0.1);
      shake(tl, panel, land + 0.2, data.ok ? 6 : 18);
    },
  }),
});

/** Jagged lines from a point of impact, on a 936 × 640 grid. */
function cracks(rng: { between(min: number, max: number): number }): string[] {
  const origin = { x: 560, y: 300 };
  return Array.from({ length: 9 }, (_, index) => {
    const angle = (index / 9) * Math.PI * 2 + rng.between(-0.2, 0.2);
    let d = `M${origin.x} ${origin.y}`;
    for (let step = 1; step <= 5; step++) {
      const reach = step * rng.between(95, 150);
      const bend = angle + rng.between(-0.16, 0.16);
      d += `L${(origin.x + Math.cos(bend) * reach).toFixed(1)} ${(origin.y + Math.sin(bend) * reach).toFixed(1)}`;
    }
    return d;
  });
}

/** Every failed attempt hits the glass; the last one cracks the frame. */
export const crack = defineScene<"shell">({
  id: "core/crack",
  handles: "shell",
  when: { ok: false },
  level: "rich",
  seconds: { min: 2.5, ideal: 4, max: 8 },
  build({ data }, { seconds, rng }) {
    const tries = Math.max(1, data.tries);
    const hits = Math.min(tries, 6);
    return {
      panel: "dark",
      html: `${command(data.command)}<div class="retry"><span class="n">0</span><small>${tries === 1 ? "failed run" : "failed runs"}</small></div>${output(data.output.slice(0, 3))}
        <svg class="glass" viewBox="0 0 936 640" style="left:-48px;top:-48px;width:936px;height:640px" data-layout-ignore>${each(cracks(rng), (d) => `<path pathLength="100" d="${d}"/>`)}</svg><div class="flash" data-layout-ignore></div>`,
      timeline(tl, $, { panel }) {
        type(tl, $(".cmd .ch"), 0.05, seconds * 0.16);
        const first = seconds * 0.24;
        const gap = (seconds * 0.38) / hits;
        const number = $(".n")[0];
        const state = { value: 0 };
        for (let index = 0; index < hits; index++) {
          const at = first + index * gap;
          const value = index === hits - 1 ? tries : Math.ceil(((index + 1) * tries) / hits);
          tl.to(state, { value, duration: 0.01, onUpdate: () => void (number && (number.textContent = String(Math.round(state.value)))) }, at);
          tl.fromTo($(".retry"), { scale: 1.35 }, { scale: 1, duration: 0.25, ease: "power3.out" }, at);
          tl.fromTo($(".flash"), { opacity: 0.55 }, { opacity: 0, duration: 0.22, immediateRender: false }, at);
          shake(tl, panel, at, 9 + (index / hits) * 14);
        }
        const last = first + (hits - 1) * gap;
        tl.fromTo($(".retry"), { opacity: 0 }, { opacity: 1, duration: 0.01 }, first);
        tl.fromTo($(".glass path"), { strokeDashoffset: 101 }, { strokeDashoffset: 0, duration: 0.16, stagger: 0.012, ease: "power3.out" }, last);
        tl.fromTo($(".o"), { opacity: 0 }, { opacity: 1, duration: 0.05, stagger: 0.08 }, first + 0.2);
      },
    };
  },
});

/** A green wave washes the screen clean and leaves one large tick. */
export const flood = defineScene<"shell">({
  id: "core/flood",
  handles: "shell",
  when: { ok: true },
  level: "rich",
  seconds: { min: 2, ideal: 3, max: 8 },
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `${command(data.command)}<div class="wash" data-layout-ignore></div>
      <svg class="check" viewBox="0 0 100 100" style="left:214px;top:110px;width:340px;height:340px" data-layout-ignore><path pathLength="100" d="M10 54L38 82L92 18"/></svg>
      <div class="after">${text(data.output.at(-1) ?? "")}</div>`,
    timeline(tl, $) {
      type(tl, $(".cmd .ch"), 0.05, seconds * 0.2);
      tl.fromTo($(".wash"), { clipPath: "circle(0% at 12% 8%)" }, { clipPath: "circle(150% at 12% 8%)", duration: 0.55, ease: "power2.in" }, seconds * 0.3);
      tl.set($(".cmd"), { opacity: 0 }, seconds * 0.3 + 0.55);
      tl.fromTo($(".check path"), { strokeDashoffset: 102 }, { strokeDashoffset: 0, duration: 0.35, ease: "power3.out" }, seconds * 0.3 + 0.5);
      tl.fromTo($(".check"), { scale: 1 }, { scale: 1.06, transformOrigin: "50% 50%", duration: seconds * 0.4, ease: "sine.out" }, seconds * 0.3 + 0.7);
      tl.fromTo($(".after"), { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.2 }, seconds * 0.3 + 0.75);
    },
  }),
});


export const SHELL_CSS = `
.cmd{position:absolute;left:0;top:0;font:500 38px/56px var(--font-code);white-space:nowrap;color:var(--on-dark)}
.cmd b{color:var(--accent-on-dark)}
.out{position:absolute;left:0;top:96px;color:var(--muted-on-dark)}
.o{font:500 36px/56px var(--font-code);white-space:pre}
.result{position:absolute;left:0;top:84px;font:400 128px/150px var(--font-display);letter-spacing:-.03em;white-space:nowrap}
.result.good{color:var(--good-on-dark)}.result.bad{color:var(--bad-on-dark)}
.result~.out{top:270px}
.verdict{left:70px;top:230px;background:var(--dark)}
.retry{position:absolute;left:0;top:74px;font:400 250px/250px var(--font-display);color:var(--bad-on-dark);letter-spacing:-.05em;display:flex;align-items:flex-end;gap:24px;transform-origin:0 60%}
.retry small{font:600 48px/90px var(--font-body);letter-spacing:0}
.retry~.out{top:366px}
.glass path{fill:none;stroke:var(--on-dark);stroke-width:4;stroke-linejoin:round;stroke-dasharray:101 200}
.flash{position:absolute;inset:-60px;background:var(--bad-on-dark);opacity:0}
.wash{position:absolute;inset:-60px -120px;background:var(--good-on-dark)}
.check path{fill:none;stroke:var(--dark);stroke-width:15;stroke-linecap:square;stroke-dasharray:101 200}
.after{position:absolute;left:0;bottom:0;font:500 36px/50px var(--font-code);color:var(--dark);white-space:nowrap}
`;
