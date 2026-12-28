import { definePack } from "@ekonte/stage";
import * as floats from "./floats.js";
import { screen } from "./screen.js";

/** Terminal: a session as it would look in an editor with a file tree and a shell. */
export default definePack({
  id: "terminal",
  name: "Terminal",
  world: screen,
  animations: [
    floats.ask,
    floats.skim, floats.finder,
    floats.grep,
    floats.insert, floats.zen,
    floats.ticks, floats.alarm,
    floats.notify, floats.log, floats.split, floats.stat,
  ],
});
