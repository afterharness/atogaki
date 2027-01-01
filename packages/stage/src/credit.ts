import { harnessName, type Storyboard } from "@atogaki/schema/browser";
import { measure, rounded, write } from "./draw.js";
import { safeArea, type Brush, type Scene } from "./scene.js";

const SIZE = 26;

/**
 * The names on the credit: the harness, and as many of the models as fit.
 * Models that are left out are counted, so that the credit is never wrong.
 *
 * @param max characters there is room for.
 */
export function creditText(source: Storyboard["source"], max: number): { harness: string; models: string } {
  const crop = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, Math.max(1, most - 1))}…`);
  const harness = crop(harnessName(source.harness), max);
  const all = source.models ?? [];
  const room = max - harness.length - 2;
  for (let count = all.length; count > 0; count--) {
    const text = [...all.slice(0, count), ...(count < all.length ? [String(all.length - count)] : [])].join(" + ");
    if (text.length <= room) return { harness, models: text };
  }
  return { harness, models: all[0] && room > 8 ? crop(all[0], room) : "" };
}

/**
 * Says which harness and models did the work, on a plate halfway across the
 * frame. The stage draws it over the opening and the ending of every film, so
 * packs need not know about it. `bottom` is the plate's lower edge.
 */
export function credit(g: Brush, scene: Scene, source: Storyboard["source"], bottom: number, alpha: number): void {
  const { frame, theme } = scene;
  const { panel, onPanel, agent } = theme.colors;
  const [pad, gap, high] = [SIZE * 0.8, SIZE * 0.9, SIZE * 1.8];
  const { harness, models } = creditText(source, Math.floor((safeArea(frame).w - pad * 2) / (SIZE * 0.602)));
  const [name, model] = [{ size: SIZE, color: onPanel, weight: 800 }, { size: SIZE, color: agent }] as const;
  const first = measure(g, scene, harness, name);
  const w = first + (models ? gap + measure(g, scene, models, model) : 0) + pad * 2;
  const x = (frame.width - w) / 2;
  const y = bottom - high;
  g.save();
  g.globalAlpha *= alpha;
  g.fillStyle = panel;
  rounded(g, { x, y, w, h: high }, 7);
  g.fill();
  write(g, scene, harness, x + pad, y + high / 2 + 1, name);
  if (models) write(g, scene, models, x + pad + first + gap, y + high / 2 + 1, model);
  g.restore();
}
