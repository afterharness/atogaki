import type { FilmContext, World } from "@ekonte/stage";

/**
 * The blueprint's world: numbered details on one large drafted sheet.
 *
 * Between beats the camera pulls back from the drawing, travels, and leans in
 * on the next detail. A detail that has not been reached is an empty frame
 * with a cross through it, which is how drawings mark an open space.
 */
export function draftingWorld({ frame, beats }: FilmContext): World {
  const { panel } = frame;
  return {
    backdrop: '<div class="grid fill"></div>',
    move(tl, camera, index, at) {
      const back = 0.8;
      const go = (place: number, scale: number) => ({ x: -frame.step.x * place * scale, y: -frame.step.y * place * scale, scale });
      tl.set(camera, { transformOrigin: `${frame.width / 2}px ${frame.height / 2}px` }, 0);
      tl.to(camera, { ...go(index - 0.5, back), duration: 0.25, ease: "sine.in" }, at - 0.25);
      tl.to(camera, { ...go(index, 1), duration: 0.25, ease: "power2.out" }, at);
    },
    timeline(tl, $) {
      for (const [index, { beat, start }] of beats.entries()) {
        const cell = $(`#beat-${index}`)[0];
        if (!cell) continue;
        const [x, y, w, h] = [panel.x, panel.y, panel.w, panel.h];
        const corner = (cx: number, cy: number, sx: number, sy: number) => `M${cx - 26 * sx} ${cy}H${cx + 40 * sx}M${cx} ${cy - 26 * sy}V${cy + 40 * sy}`;
        cell.insertAdjacentHTML(
          "beforeend",
          `<div class="sheet" data-layout-ignore><svg viewBox="0 0 ${frame.width} ${frame.height}" width="${frame.width}" height="${frame.height}"><path d="${corner(x, y, 1, 1)}${corner(x + w, y, -1, 1)}${corner(x, y + h, 1, -1)}${corner(x + w, y + h, -1, -1)}"/></svg>
          <span style="left:${x + 44}px;top:${y - 46}px">DETAIL ${index + 1}/${beats.length}</span><span style="right:${frame.width - x - w + 44}px;top:${y - 46}px">${beat.action.toUpperCase()}</span></div>`,
        );
        if (index === 0) continue;
        const art = cell.querySelector(".panel");
        art?.insertAdjacentHTML(
          "beforeend",
          `<div class="void fill" data-layout-ignore><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path pathLength="100" d="M0 0L${w} ${h}"/><path pathLength="100" d="M${w} 0L0 ${h}"/></svg><b>${index + 1}</b></div>`,
        );
        const previous = beats[index - 1]?.start ?? 0;
        const lines = [...cell.querySelectorAll<HTMLElement>(".void path")];
        tl.fromTo(lines, { strokeDashoffset: 100.5 }, { strokeDashoffset: 0, duration: 0.7, stagger: 0.35, ease: "power1.inOut" }, previous + 0.4);
        tl.to(cell.querySelector(".void"), { autoAlpha: 0, duration: 0.15, ease: "none" }, start - 0.1);
      }
    },
  };
}

export const WORLD_CSS = `
.grid{background:linear-gradient(var(--ink) 2px,transparent 2px) 0 0/100% 160px,linear-gradient(90deg,var(--ink) 2px,transparent 2px) 0 0/160px 100%,linear-gradient(var(--ink) 1px,transparent 1px) 0 0/100% 32px,linear-gradient(90deg,var(--ink) 1px,transparent 1px) 0 0/32px 100%;opacity:.09}
.panel{border:3px solid var(--ink)}
.caption{font-weight:700;font-size:92px;line-height:1;letter-spacing:-.005em}
.spotlight .caption{font-size:112px}
.sheet svg{position:absolute;left:0;top:0}
.sheet path{fill:none;stroke:var(--ink);stroke-width:3}
.sheet span{position:absolute;font:600 32px/36px var(--font-display);letter-spacing:.06em;color:var(--muted)}
.void{background:var(--light)}
.void svg{position:absolute}
.void path{fill:none;stroke:var(--muted);stroke-width:2;stroke-dasharray:100.5 200;opacity:.6}
.void b{position:absolute;left:50%;top:50%;width:150px;height:150px;margin:-75px;border:3px solid var(--ink);border-radius:50%;background:var(--light);font:700 90px/144px var(--font-display);text-align:center}
`;
