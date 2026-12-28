import { definePack } from "@ekonte/stage";
import * as agents from "./agents.js";
import * as edit from "./edit.js";
import * as net from "./net.js";
import * as open from "./open.js";
import * as payoff from "./payoff.js";
import * as prompt from "./prompt.js";
import * as read from "./read.js";
import * as search from "./search.js";
import { SHARED_CSS } from "./shared.js";
import * as shell from "./shell.js";
import { sheetWorld, WORLD_CSS } from "./world.js";

/**
 * The core pack: every action at every level, drawn as a storyboard sheet.
 * It is always loaded, and fills in whatever another pack does not cover.
 */
export default definePack({
  id: "core",
  name: "Storyboard",
  world: sheetWorld,
  css: WORLD_CSS,
  sceneCss: [
    SHARED_CSS,
    open.OPEN_CSS,
    prompt.PROMPT_CSS,
    read.READ_CSS,
    search.SEARCH_CSS,
    edit.EDIT_CSS,
    shell.SHELL_CSS,
    net.NET_CSS,
    agents.AGENTS_CSS,
    payoff.PAYOFF_CSS,
  ].join(""),
  scenes: [
    open.stamp, open.tally,
    prompt.typed, prompt.swell, prompt.burst,
    read.ticker, read.fan, read.flight, read.single,
    search.counter, search.highlighter, search.radar,
    edit.weight, edit.slide, edit.burn, edit.assemble, edit.rewrite,
    shell.plain, shell.verdict, shell.crack, shell.flood,
    net.ping, net.packet, net.handshake,
    agents.tags, agents.lanes, agents.race,
    payoff.card, payoff.counters, payoff.reassemble,
  ],
});
