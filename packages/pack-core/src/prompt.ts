import { defineScene, each, letters, text } from "@ekonte/stage";
import { type } from "./shared.js";

const box = (inner: string, className = "") =>
  `<div class="ask ${className}" data-fit="36"><span class="ask-text">${inner}</span></div>`;

/** The request types itself into a text box. */
export const typed = defineScene<"prompt">({
  id: "core/typed",
  handles: "prompt",
  level: "quiet",
  seconds: { min: 1.5, ideal: 3.5, max: 8 },
  build: ({ data }, { seconds }) => ({
    html: box(letters(data.text)),
    timeline(tl, $) {
      type(tl, $(".ch"), 0.25, seconds * 0.5);
    },
  }),
});

/** Splits a prompt into words and marks the important ones. */
function emphasized(prompt: string, keywords: string[]): string {
  const keys = new Set(keywords.map((word) => word.toLowerCase()));
  return prompt
    .split(/\s+/)
    .map((word) => {
      const isKey = keys.has(word.toLowerCase().replace(/[^\p{L}\p{N}-]/gu, ""));
      return `<span class="w ${isKey ? "key" : ""}" data-layout-allow-overlap>${text(word)}</span>`;
    })
    .join(" ");
}

/** Words land one at a time and the key ones swell and stay highlighted. */
export const swell = defineScene<"prompt">({
  id: "core/swell",
  handles: "prompt",
  level: "standard",
  seconds: { min: 2.5, ideal: 3.5, max: 8 },
  needs: ["keywords"],
  build: ({ data }, { seconds }) => ({
    html: `<div class="ask loud" data-fit="40">${emphasized(data.text, data.keywords)}</div>`,
    timeline(tl, $) {
      const words = $(".w");
      const step = (seconds * 0.45) / words.length;
      for (const [index, word] of words.entries()) {
        const at = 0.2 + index * step;
        tl.fromTo(word, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.18, ease: "power3.out" }, at);
        if (!word.classList.contains("key")) continue;
        tl.fromTo(word, { backgroundSize: "0% 100%" }, { backgroundSize: "100% 100%", duration: 0.3, ease: "power2.inOut" }, seconds * 0.55 + (index / words.length) * seconds * 0.2);
        tl.fromTo(word, { scale: 1 }, { scale: 1.1, duration: 0.14, repeat: 1, yoyo: true, ease: "power2.out" }, seconds * 0.55 + (index / words.length) * seconds * 0.2);
      }
    },
  }),
});

/** The box draws itself, then its words burst out and settle as a file tree. */
export const burst = defineScene<"prompt">({
  id: "core/burst",
  handles: "prompt",
  level: "rich",
  seconds: { min: 3, ideal: 4, max: 8 },
  build({ data }, { seconds, rng }) {
    const nodes = Array.from({ length: 22 }, (_, index) => {
      const depth = index === 0 ? 0 : index < 5 ? 1 : 2;
      const x = [60, 300, 560][depth] as number;
      const y = depth === 0 ? 276 : depth === 1 ? 75 + (index - 1) * 134 : 16 + (index - 5) * 32;
      return { x: x + (depth === 2 ? rng.between(-20, 170) : 0), y, parent: depth === 0 ? -1 : depth === 1 ? 0 : 1 + Math.floor((index - 5) / 4.3) };
    });
    const link = (node: (typeof nodes)[number]) => {
      const from = nodes[node.parent];
      return from ? `<path class="limb" pathLength="100" d="M${from.x} ${from.y}C${(from.x + node.x) / 2} ${from.y} ${(from.x + node.x) / 2} ${node.y} ${node.x} ${node.y}"/>` : "";
    };
    return {
      html: `<svg class="tree" viewBox="0 0 768 552" style="left:0;top:0;width:768px;height:552px">${each(nodes, link)}${each(nodes, (node, index) => `<circle class="node" cx="${node.x}" cy="${node.y}" r="${index === 0 ? 20 : index < 5 ? 14 : 9}"/>`)}</svg>
        <svg class="edges" viewBox="0 0 768 552" style="left:0;top:0;width:768px;height:552px"><rect x="3" y="3" width="762" height="546" pathLength="100"/></svg>
        <div class="ask bare" data-fit="36">${emphasized(data.text, data.keywords)}</div>`,
      timeline(tl, $) {
        const leave = seconds * 0.82;
        tl.fromTo($(".edges rect"), { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.45, ease: "power2.inOut" }, 0.05);
        tl.fromTo($(".w"), { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.18, stagger: (seconds * 0.32) / $(".w").length, ease: "power3.out" }, 0.35);
        tl.to($(".edges"), { opacity: 0, scale: 1.12, transformOrigin: "50% 50%", duration: 0.25, ease: "power2.in" }, leave);
        for (const word of $(".w")) {
          tl.to(word, { x: rng.between(-420, 420), y: rng.between(-320, 320), rotation: rng.between(-50, 50), scale: 0.1, opacity: 0, duration: 0.38, ease: "power3.in" }, leave);
        }
        tl.fromTo($(".node"), { scale: 0, transformOrigin: "50% 50%" }, { scale: 1, duration: 0.25, stagger: 0.012, ease: "back.out(2.5)" }, leave + 0.24);
        tl.fromTo($(".limb"), { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.35, stagger: 0.01, ease: "power2.out" }, leave + 0.26);
      },
    };
  },
});

export const PROMPT_CSS = `
.ask{position:absolute;inset:0;padding:30px 36px;border:4px solid var(--ink);border-radius:26px;font:600 88px/1.2 var(--font-body);background:var(--light);overflow:hidden}
.ask.loud{border:0;border-radius:0;padding:6px 0;font:400 104px/1.1 var(--font-display);letter-spacing:-.02em;background:none}
.ask.bare{border:0;background:none}
.w{display:inline-block;transform-origin:50% 60%}
.w.key{color:var(--accent)}
.loud .key{background:linear-gradient(color-mix(in srgb,var(--accent) 20%,transparent),color-mix(in srgb,var(--accent) 20%,transparent)) no-repeat 0 0}
.edges rect{fill:none;stroke:var(--ink);stroke-width:5;stroke-dasharray:100}
.limb{fill:none;stroke:var(--accent);stroke-width:4;stroke-dasharray:100}
.node{fill:var(--accent)}
`;
