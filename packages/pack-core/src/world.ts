import type { Action } from "@ekonte/schema/browser";
import { each, type FilmContext, type World } from "@ekonte/stage";

/** Pencil sketches for shots that have not been drawn yet, on a 200 × 140 grid. */
const SKETCHES: Record<Action, string> = {
  open: "M20 20H180V120H20ZM20 20L180 120M180 20L20 120",
  prompt: "M20 30H180V110H70L45 132V110H20ZM45 55H150M45 80H120",
  read: "M35 25H110V125H35ZM75 15H150V115H110M90 45H135M90 65H135",
  search: "M85 25A42 42 0 1 0 85.1 25ZM116 96L160 132",
  edit: "M30 125L42 88L130 15L155 42L67 115ZM42 88L67 115",
  shell: "M20 20H180V120H20ZM40 50L65 70L40 90M80 92H120",
  net: "M20 70H165M140 45L170 70L140 95M100 20A50 50 0 1 0 100.1 20Z",
  agents: "M25 30H175M25 70H175M25 110H175M60 18V42M120 58V82M90 98V122",
  payoff: "M30 75L80 120L172 22",
};

/** Seconds and frames, the way storyboard sheets write shot lengths. */
function timing(seconds: number): string {
  const frames = Math.round((seconds % 1) * 24);
  return `${Math.floor(seconds)}+${String(frames).padStart(2, "0")}`;
}

/**
 * The core pack's world: a storyboard sheet.
 *
 * Shots are panels down a ruled page, numbered on the left and timed on the
 * right. The next panel is only a blue pencil sketch until the camera arrives
 * and it becomes a finished drawing.
 */
export function sheetWorld({ frame, beats }: FilmContext): World {
  const vertical = frame.step.y > 0;
  return {
    timeline(tl, $) {
      for (const [index, { beat, start }] of beats.entries()) {
        const cell = $(`#beat-${index}`)[0];
        const panel = cell?.querySelector<HTMLElement>(".panel");
        if (!cell || !panel) continue;
        const { x, y, w } = frame.panel;
        cell.insertAdjacentHTML(
          "afterbegin",
          `<div class="sheet-rules" data-layout-ignore>${each([0, 1], (side) => `<i style="${vertical ? `left:${side === 0 ? x - 12 : x + w + 8}px;top:0;width:3px;height:100%` : `top:${side === 0 ? 70 : frame.height - 70}px;left:0;height:3px;width:100%`}"></i>`)}
          <span style="left:${x}px;top:${y - 44}px">CUT ${index + 1}</span><span style="right:${frame.width - x - w}px;top:${y - 44}px">${timing(beat.seconds)}</span></div>`,
        );
        if (index === 0) continue;
        panel.insertAdjacentHTML(
          "beforeend",
          `<div class="rough fill" data-layout-ignore><svg viewBox="0 0 200 140" style="left:50%;top:50%;width:460px;height:322px;margin:-161px 0 0 -230px"><path d="${SKETCHES[beat.action]}" pathLength="100"/></svg></div>`,
        );
        const rough = panel.lastElementChild as HTMLElement;
        const previous = beats[index - 1]?.start ?? 0;
        tl.fromTo(rough.querySelector("path"), { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: Math.min(1.2, start - previous - 0.4), ease: "power1.inOut" }, previous + 0.2);
        tl.to(rough, { autoAlpha: 0, duration: 0.18, ease: "none" }, start - 0.12);
      }
    },
  };
}

export const WORLD_CSS = `
.panel{border:5px solid var(--ink)}
.sheet-rules i{position:absolute;background:var(--accent);opacity:.28}
.sheet-rules span{position:absolute;font:500 28px/36px var(--font-code);color:var(--accent)}
.rough{background:var(--light)}
.rough svg{position:absolute;overflow:visible}
.rough svg path{fill:none;stroke:var(--accent);stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:100}
.spotlight .caption{font-size:92px}
`;
