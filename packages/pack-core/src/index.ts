import { definePack } from "@atogaki/stage";
import * as works from "./works.js";
import * as change from "./change.js";
import { city } from "./city.js";
import * as light from "./light.js";
import * as look from "./look.js";
import { powerCut, searchlights, skyline } from "./openings.js";
import * as signal from "./signal.js";

/**
 * The core pack: a city, and at least one animation for every action. It is
 * always loaded, and steps in where another pack has nothing to play.
 */
export default definePack({
  id: "core",
  name: "City",
  world: city,
  animations: [
    signal.entry, light.awaken,
    look.scan, look.pages, look.lock,
    look.searchlight, look.pings,
    change.callout, change.pour, change.print, change.stack, change.breakthrough,
    light.raise, light.mend,
    signal.wave, signal.ticks, signal.strike, signal.quake, signal.cargo,
    signal.uplink, signal.snapshot, signal.gatherUp, light.seal, signal.split, signal.reveal,
    works.gantry, works.switchyard, works.splice, works.dispatch,
    works.constellation, works.periscope, works.echoMap, works.lift,
    works.vault, works.brownout, works.courier, works.hangar,
  ],
  openings: [powerCut, searchlights, skyline],
});
