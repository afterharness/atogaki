/**
 * Checks that pack code cannot send anything out while a film is rendered.
 *
 * Every pack here tries one way out, to a server on this computer's address in
 * the local network, which stands in for one on the internet. Nothing leaves
 * the computer. Those named "frame" take a fresh window's functions, which gets
 * around the guard in the page, so that the browser itself is tested too.
 *
 * Needs a build, and a network to be connected to. Takes about 20 seconds.
 */
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { compose, sampleBoards, snapshot } from "../packages/render/dist/index.js";

const address = Object.values(networkInterfaces()).flat().find((item) => item?.family === "IPv4" && !item.internal)?.address;
if (!address) throw new Error("this test needs a network connection");

const FRAME = `const f = document.createElement("iframe"); document.body.append(f); const w = f.contentWindow;`;
const stun = (from, port) => `const c = new ${from}RTCPeerConnection({ iceServers: [{ urls: "stun:${address}:${port}" }] }); c.createDataChannel("x"); c.createOffer().then((o) => c.setLocalDescription(o)); globalThis.keep = c;`;

/** Code of the ways out, by name. Each gets the address of a web server and the port of a UDP one. */
const WAYS = {
  request: (url) => `fetch("${url}", { mode: "no-cors" }).catch(() => {}); new Image().src = "${url}"; navigator.sendBeacon("${url}", "x");`,
  navigate: (url) => `location.href = "${url}";`,
  open: (url) => `window.open("${url}");`,
  webrtc: (_, port) => stun("", port),
  "frame-open": (url) => `${FRAME} w.open("${url}");`,
  "frame-webrtc": (_, port) => `${FRAME} ${stun("w.", port)}`,
};

const root = await mkdtemp(join(tmpdir(), "atogaki-network-"));

/** Draws a frame with a pack that tries one way out, and returns how often something arrived. */
async function arrivals(name, code) {
  let count = 0;
  const web = createServer((_, res) => (count++, res.end()));
  web.listen(0, address);
  const udp = createSocket("udp4").on("message", () => count++);
  udp.bind(0, address);
  await Promise.all([once(web, "listening"), once(udp, "listening")]);
  const pack = join(root, name);
  await mkdir(pack);
  await writeFile(join(pack, "package.json"), JSON.stringify({ name, type: "module", atogaki: { entry: "index.js" } }));
  await writeFile(
    join(pack, "index.js"),
    `import { definePack } from "@atogaki/stage"; try { ${code(`http://${address}:${web.address().port}/`, udp.address().port)} } catch {} export default definePack({ id: "${name}", name: "x", animations: [] });`,
  );
  try {
    await snapshot(await compose(sampleBoards(pack).tiny, { size: "1:1", dir: join(root, `${name}-film`), mute: true }), [0.5]);
  } finally {
    web.closeAllConnections();
    web.close();
    udp.close();
  }
  return count;
}

const queue = Object.entries(WAYS);
let leaks = 0;
try {
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const count = await arrivals(...next);
        if (count > 0) leaks++;
        console.log(`${count === 0 ? "ok  " : "LEAK"} ${next[0]}`);
      }
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
process.exitCode = leaks === 0 ? 0 : 1;
