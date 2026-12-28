import { definePack } from "@ekonte/stage";
import * as scenes from "./scenes.js";
import { draftingWorld, WORLD_CSS } from "./world.js";

/** Blueprint: a session as the drawings, load tests, and elevation of a building. */
export default definePack({
  id: "blueprint",
  name: "Blueprint",
  world: draftingWorld,
  css: WORLD_CSS,
  sceneCss: scenes.SCENES_CSS,
  scenes: [
    scenes.titleblock, scenes.brief, scenes.survey, scenes.compass,
    scenes.draft, scenes.part, scenes.revision,
    scenes.stress, scenes.holds, scenes.storeys, scenes.elevation,
  ],
});
