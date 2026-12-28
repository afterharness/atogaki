import type { FilmContext, World } from "@ekonte/stage";
import { each } from "@ekonte/stage";
import { HEART, sprite } from "./sprites.js";

/** Points a beat is worth, so the score climbs through the film. */
const worth = (seconds: number, spotlight: boolean) => Math.round(seconds * 40) * 10 * (spotlight ? 5 : 1);

/**
 * The arcade's world: every beat is a stage on one cabinet screen.
 *
 * The camera flips between stages in eight hard steps, like old scrolling
 * games. Each stage has a status line with the running score, and a heart is
 * lost on the stages where something fails. The next stage waits below with
 * its title card up.
 */
export function cabinetWorld({ frame, rng, beats }: FilmContext): World {
  const stars = Array.from({ length: 60 }, () => ({ x: rng.between(0, frame.width), y: rng.between(0, frame.height), size: rng.pick([6, 6, 6, 10]) }));
  return {
    backdrop: each(stars, (star) => `<i class="star" style="left:${Math.round(star.x)}px;top:${Math.round(star.y)}px;width:${star.size}px;height:${star.size}px"></i>`),
    move(tl, camera, index, at) {
      tl.to(camera, { x: -frame.step.x * index, y: -frame.step.y * index, duration: 0.5, ease: "steps(8)" }, at - 0.25);
    },
    timeline(tl, $) {
      const lights = $(".star");
      for (const [index, light] of lights.entries()) {
        tl.fromTo(light, { opacity: 0.2 }, { opacity: 0.9, duration: 0.01, repeat: Math.ceil((beats.at(-1)?.start ?? 0) / 1.2), repeatDelay: 0.6, yoyo: true }, (index % 7) * 0.17);
      }
      let score = 0;
      let hearts = 3;
      for (const [index, { beat, start }] of beats.entries()) {
        const failed = beat.action === "shell" && !beat.data.ok;
        if (failed) hearts = Math.max(1, hearts - 1);
        const cell = $(`#beat-${index}`)[0];
        cell?.insertAdjacentHTML(
          "beforeend",
          `<div class="hud" data-layout-ignore style="left:${frame.panel.x}px;width:${frame.panel.w}px;top:${frame.panel.y - 62}px"><span>${String(score).padStart(6, "0")}</span><span>STAGE ${index + 1}</span><span class="hearts">${each([0, 1, 2], (heart) => `<span class="${heart < hearts ? "" : "spent"}">${sprite(HEART, 35)}</span>`)}</span></div>`,
        );
        if (index > 0 && cell) {
          const previous = beats[index - 1]?.start ?? 0;
          cell.querySelector(".panel")?.insertAdjacentHTML("beforeend", `<div class="next fill" data-layout-ignore><b>STAGE ${index + 1}</b><span>GET READY</span></div>`);
          tl.fromTo(cell.querySelector(".next span"), { opacity: 1 }, { opacity: 0, duration: 0.01, repeat: Math.floor((start - previous) / 0.41), repeatDelay: 0.4, yoyo: true }, previous);
          tl.set(cell.querySelector(".next"), { autoAlpha: 0 }, start);
        }
        score += worth(beat.seconds, beat.spotlight === true);
      }
    },
  };
}

export const WORLD_CSS = `
.panel{border:0;box-shadow:0 0 0 8px var(--ink),0 0 0 16px var(--paper),0 0 0 22px var(--accent)}
.panel::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.16) 0 3px,transparent 3px 8px);pointer-events:none}
.caption{font-weight:700;font-size:58px;line-height:1.08;letter-spacing:-.05em}
.spotlight .caption{font-size:70px}
.star{position:absolute;background:var(--muted)}
.hud{position:absolute;display:flex;justify-content:space-between;font:400 30px/36px var(--font-display);color:var(--ink)}
.hud .hearts{display:flex;gap:8px}.hud .hearts .spent{opacity:.22}
.sprite{position:static;display:block}
.next{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font:400 44px/1.2 var(--font-display);color:var(--accent-on-dark);background:var(--dark)}
.next b{font:700 120px/1 var(--font-display);letter-spacing:-.08em;color:var(--on-dark)}
`;
