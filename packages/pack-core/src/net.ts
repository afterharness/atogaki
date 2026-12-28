import { defineScene, text } from "@ekonte/stage";
import { shake } from "./shared.js";

const good = (status: number | null) => status === null || status < 400;

/** The host's name with rings spreading from it. */
export const ping = defineScene<"net">({
  id: "core/ping",
  handles: "net",
  level: "quiet",
  seconds: { min: 1.5, ideal: 2, max: 4 },
  build: ({ data }, { seconds }) => ({
    html: `<svg viewBox="0 0 768 552" style="left:0;top:0;width:768px;height:552px" data-layout-ignore><circle class="ring" cx="384" cy="210" r="190"/><circle class="ring" cx="384" cy="210" r="190"/><circle class="core" cx="384" cy="210" r="34"/></svg><div class="host" data-fit="32">${text(data.host)}</div>`,
    timeline(tl, $) {
      for (const [index, ring] of $(".ring").entries()) {
        tl.fromTo(ring, { scale: 0.1, opacity: 1, transformOrigin: "50% 50%" }, { scale: 1.2, opacity: 0, duration: seconds * 0.55, ease: "power1.out" }, index * seconds * 0.35);
      }
      tl.fromTo($(".host"), { y: 20 }, { y: 0, duration: 0.3, ease: "power3.out" }, 0);
    },
  }),
});

/** A packet leaves, reaches the host, and comes back with an answer. */
export const packet = defineScene<"net">({
  id: "core/packet",
  handles: "net",
  level: "standard",
  seconds: { min: 1.5, ideal: 2.5, max: 4 },
  build: ({ data }, { seconds }) => ({
    html: `<div class="end here">you</div><div class="end there"></div><div class="wire"></div><div class="packet">${text(data.method)}</div><div class="host" data-fit="32">${text(data.host)}</div>`,
    timeline(tl, $) {
      const leg = seconds * 0.34;
      tl.fromTo($(".packet"), { x: 0 }, { x: 296, duration: leg, ease: "power2.inOut" }, 0.1);
      tl.to($(".there"), { scale: 1.2, duration: 0.1, repeat: 1, yoyo: true }, 0.1 + leg);
      tl.set($(".packet"), { textContent: String(data.status ?? "OK"), backgroundColor: good(data.status) ? "var(--good)" : "var(--bad)" }, 0.15 + leg);
      tl.to($(".packet"), { x: 0, duration: leg, ease: "power2.inOut" }, 0.2 + leg);
    },
  }),
});

/** Request and answer drawn line by line, then the status slams down. */
export const handshake = defineScene<"net">({
  id: "core/handshake",
  handles: "net",
  level: "rich",
  seconds: { min: 2, ideal: 3, max: 4 },
  needs: ["status"],
  build: ({ data }, { seconds }) => ({
    panel: "dark",
    html: `<svg viewBox="0 0 768 552" style="left:0;top:0;width:768px;height:552px" data-layout-ignore><path class="life" d="M60 80V540M708 80V540"/>
      <path class="msg" pathLength="100" d="M60 130L708 180M684 160L708 180L680 194"/><path class="msg" pathLength="100" d="M708 230L60 280M84 260L60 280L88 294"/><path class="msg" pathLength="100" d="M60 330L708 380M684 360L708 380L680 394"/></svg>
      <div class="host top" data-fit="32">${text(data.host)}</div><div class="stamp code-stamp ${good(data.status) ? "good" : "bad"}" data-layout-allow-occlusion>${data.status ?? "OK"}</div>`,
    timeline(tl, $, { panel }) {
      tl.fromTo($(".msg"), { strokeDashoffset: 101 }, { strokeDashoffset: 0, duration: seconds * 0.16, stagger: seconds * 0.17, ease: "power2.inOut" }, 0.1);
      tl.fromTo($(".code-stamp"), { opacity: 0, scale: 2.6 }, { opacity: 1, scale: 1, rotation: -6, duration: 0.2, ease: "power4.in" }, seconds * 0.62);
      shake(tl, panel, seconds * 0.62 + 0.2, 14);
    },
  }),
});

export const NET_CSS = `
.ring{fill:none;stroke:var(--accent);stroke-width:8}.core{fill:var(--accent)}
.host{position:absolute;left:0;bottom:16px;width:100%;height:80px;text-align:center;font:500 48px/80px var(--font-code);white-space:nowrap}
.host.top{top:0;bottom:auto;text-align:right}
.end{position:absolute;top:150px;width:150px;height:150px;border:6px solid var(--ink);border-radius:26px;font:600 40px/138px var(--font-body);text-align:center}
.here{left:0}.there{right:0;border-radius:50%;background:var(--accent)}
.wire{position:absolute;left:150px;right:150px;top:222px;height:6px;background:var(--muted);opacity:.4}
.packet{position:absolute;left:166px;top:185px;width:150px;height:80px;background:var(--accent);color:var(--light);font:800 38px/80px var(--font-code);text-align:center;border-radius:12px}
.life{stroke:var(--muted-on-dark);stroke-width:4;stroke-dasharray:10 12;fill:none}
.msg{stroke:var(--accent-on-dark);stroke-width:7;fill:none;stroke-dasharray:101 200;stroke-linecap:round}
.code-stamp{left:210px;top:210px;font-size:170px;background:var(--dark)}
`;
