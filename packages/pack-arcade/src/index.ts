import { definePack } from "@ekonte/stage";
import * as scenes from "./scenes.js";
import { cabinetWorld, WORLD_CSS } from "./world.js";

/** Arcade: a session as a run through an old cabinet game, bugs as bosses. */
export default definePack({
  id: "arcade",
  name: "Arcade",
  world: cabinetWorld,
  css: WORLD_CSS,
  sceneCss: scenes.SCENES_CSS,
  scenes: [
    scenes.title, scenes.quest, scenes.collect, scenes.dungeon,
    scenes.stack, scenes.wall, scenes.powerup,
    scenes.boss, scenes.clear, scenes.coop, scenes.highscore,
  ],
});
