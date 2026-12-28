# Writing a pack

A pack is an npm package or a folder. It can bring animations, a world, or both. An animation shows one kind of action, such as a file being read. A world is the place the whole film happens in. Whatever a pack leaves out comes from the core pack, so one animation is a useful start.

## A pack with one animation

```text
my-pack/
  package.json
  index.js
```

```json
{
  "name": "my-pack",
  "type": "module",
  "ekonte": {
    "entry": "index.js",
    "animations": { "run": ["shockwave"] }
  }
}
```

```js
import { defineAnimation, definePack, easeOut, fade, part, ring, terminal } from "@ekonte/stage";

const shockwave = defineAnimation({
  id: "my-pack/shockwave",
  handles: "run",
  when: { ok: false },
  draw(g, { p, out, data, agent, scene, theme }) {
    const k = easeOut(part(p, 0.4, 1));
    ring(g, agent, 700 * k, 20 * (1 - k), fade(theme.colors.bad, 1 - k));
    terminal(g, scene, data.command, part(p, 0, 0.3), { alpha: 1 - out });
  },
  affect: ({ p }) => ({ shake: 20 * part(p, 0.4, 0.45) * (1 - part(p, 0.5, 1)) }),
});

export default definePack({ id: "my-pack", name: "My pack", animations: [shockwave] });
```

Test it, then use it, on its own or next to others:

```sh
ekonte pack test ./my-pack
ekonte plan latest --pack ./my-pack
ekonte plan latest --pack arcade --with ./my-pack
```

The folder can be anywhere: Ekonte supplies `@ekonte/stage` when it bundles a pack. The package is not on npm yet, so for editor support, keep your pack in this repo's `packages` folder.

`ekonte.animations` in `package.json` lists your animations by action. Pack code never runs in Node, so this is how `ekonte animations` and `--animations` know them. The pack test reports a list that is out of date.

## What the stage does for you

The stage reads the storyboard and keeps track of everything that has a state: which files are there and how long they are, what the agents are doing, where the camera is, and how light it is. All of that goes on whether or not an animation plays. An animation only adds the moment on top: the beam, the sparks, the code.

The stage also draws the credit, which names the harness and its models. It is at the bottom of the frame during the opening prompt, and above the numbers at the end, 140 pixels from the bottom. Leave room for it there.

That is why animations work in every world. They ask where a file is instead of deciding it.

## How an animation is chosen

An animation can play a step when all of these hold:

- `handles` is the step's action: `prompt`, `read`, `search`, `edit`, `run`, `web`, `commit`, `spawn`, or `end`.
- `when` matches the step's data, for example `{ ok: false }`.
- Every list named in `needs` has something in it, such as `lines` or `output`.
- The step lasts at least `min` seconds.
- `spotlight: true` is only for the film's turning point, and then goes first.

Among those that fit, more specific ones are likelier and repeats are avoided. The choice depends only on the storyboard's seed. The data of every action is described in [`storyboard.schema.json`](../packages/schema/json/storyboard.schema.json).

## Drawing

`draw(g, shot)` gets a canvas context and runs for every frame. All positions are screen pixels of a frame 1080 px high.

| In the shot | |
| --- | --- |
| `p` | Progress of the step, 0 to 1 |
| `out` | 0 during the step, then up to 1 over the next third of a second. Fade out with it |
| `data` | What happened: the command, the changed lines, the file names |
| `visits` | The files of this step in order, each as `{ file, p }` with its own progress |
| `file.view` | Where a file is on screen right now, as `x`, `y`, `w`, `h` |
| `agent` | Position and speed of whoever does this |
| `scene` | Everything else: all files, all agents, the camera, the light, and `crew`, the subagents that are at work together |
| `theme`, `rng`, `frame` | Colors and fonts, seeded randomness, and the frame's size |

Most steps last about a second, so get to the point: have it readable by `p` 0.4. Edits that show code last two to five seconds. Let the code stream in until about `p` 0.8, and leave the rest for reading.

- Draw anything from the session with `tag`, `terminal`, `diff`, or `write`. They draw hidden text as bars, which is all abstract mode needs from you, and they stay inside the frame.
- In an edit, show the code. `diff` streams it in on a panel. If your animation shows the edit some other way, call `codeBeside(g, shot)` at the end of `draw`, and the code streams in next to the file. In abstract mode, where there is nothing to read, it draws nothing.
- An edit can have a whole function or patch in `lines`, up to 48 lines, and all of it should be seen. `diff` wraps long lines and scrolls along with the writing. `panel` tells how large it will be, and `besideFile` finds a place for it.
- Two edits by different agents can play at once. Then `scene.board` is the part of the frame that yours gets, and `panel` and `besideFile` already go by it. If you place a panel yourself, check for it.
- Add no words of your own. The transcript has enough.
- Use `part(p, 0.2, 0.6)` for the progress of a part, with `easeOut`, `easeInOut`, `easeBack`, and `pulse`. `glow`, `ring`, and `arc` cover light, circles, and flight paths.
- `affect` can shake the camera or darken the scene. `under: true` draws below the files.

A frame must look the same no matter which frame was drawn before it, because frames are rendered in parallel and out of order. Compute everything from the shot and keep nothing between calls. Take randomness from `rng`, which restarts for every frame, so call it the same number of times whatever `p` is. `Math.random` and the clock throw an error, and the page blocks the network.

## Worlds

A world decides what a file looks like and where it stands.

```js
const world = {
  layout: (files, { frame, rng }) => files.map((file) => ({ x, y, w, h })),
  box: (place, lines, file) => ({ x, y, w, h }),
  zoom: { near: 2, far: 0.3 },
  backdrop(g, scene) {},
  ground(g, scene) {},
  files(g, scene) {},
  agent(g, agent, scene) {},
};
```

- `layout` gives every file a place once, in units of your choosing. `file.group` tells which folder it is in.
- `box` is the space a file takes at a number of lines. The camera and all animations go by it.
- `ground` and `files` draw in your units, with the camera already applied. `backdrop` and `agent` draw in screen pixels.
- Show the state each file has: `born`, `seen`, `heat`, `fresh`, and `bad`. Their meaning is documented in [`scene.ts`](../packages/stage/src/scene.ts).
- `scene.steps` has every step with its time, for things that stay after a step is over, such as a command history.
- `arrange` moves files as new ones appear, and `scroll` is for a world that is one fixed picture with a list of files in it. [`pack-terminal/src/screen.ts`](../packages/pack-terminal/src/screen.ts) uses both.
- `course` plans the way through the whole film at once, for a world in which everybody keeps moving. It is given every step and every visit with its time, and returns functions of time for where agents, files, and the camera are. The stage then leaves all three to it.
- `board` sets a part of the frame aside for code. A panel beside a file would slide away in a world that moves.
- `crew` is the overview that is on screen while two or more subagents work. Without it, the stage draws a strip along the top. `room` says how many pixels it needs at the top of the frame, which panels, tags, and the camera then keep clear of, and `draw` shows `crew.members`: what each is doing now, everything it has done, and its lines. `crewStrip` takes another backing for its cells, and `crewCells`, `crewEntry`, `crewSign`, and `crewTrack` are the parts to build your own from. `member.color` is also the `color` of that agent, so use it for both.
- `travel: "hop"` makes agents jump from file to file, and `hover` keeps them above.

[`pack-core/src/city.ts`](../packages/pack-core/src/city.ts) is a complete example of a world that stands still. The arcade pack has one that moves: [`course.ts`](../packages/pack-arcade/src/course.ts) turns the timeline into a level, and [`level.ts`](../packages/pack-arcade/src/level.ts) draws it.

## Themes

Use `scene.theme.colors` and `scene.scenery` instead of fixed colors, and your pack works with every theme. `scenery` moves from the theme's `start` to its `finish` over the film.

A pack can bring its own theme as JSON, named in `package.json` as `"theme": "theme.json"` next to `entry`. Font files are npm paths, such as `@fontsource/silkscreen/files/silkscreen-latin-400-normal.woff2`, or paths inside the pack. See [`pack-arcade/theme.json`](../packages/pack-arcade/theme.json).

## Sounds

A pack can bring sounds as JSON, named in `package.json` as `"sounds": "sounds.json"` next to `entry`. It has no code: the renderer makes the soundtrack from the description. A film uses the sounds of its main pack, not of those that join in.

```json
{
  "voices": {
    "key": {
      "vary": { "pitch": 0.08, "gain": 0.4 },
      "layers": [
        { "wave": "noise", "decay": 0.03, "filter": { "kind": "band", "hz": 2400 } },
        { "wave": "sine", "hz": 200, "to": 120, "decay": 0.06, "gain": 0.3 }
      ]
    },
    "buzz": { "room": 0.3, "layers": [{ "wave": "saw", "hz": 140, "to": 90, "decay": 0.4 }] }
  },
  "cues": {
    "edit": [{ "voice": "key", "follow": "text", "from": 0.1, "to": 0.84 }],
    "run": [{ "voice": "buzz", "when": { "ok": false }, "from": 0.45 }]
  }
}
```

- Text that starts with a space is most of the text, so a quiet voice for `space` makes the typing nearly silent. Leave `space` out unless spaces should sound different.
- A **voice** is up to eight layers of waves or noise. `vary` makes every hit a little different, and `room` adds echo.
- A voice can be cut from recordings instead, or as well: `"takes": [{ "file": "./keys.wav", "from": 0.45, "seconds": 0.08 }]`. Every hit plays another take. Use them for real things, such as keys, which are hard to synthesize. `file` is a path inside the pack or an npm path. Check that its license allows use in videos.
- A **cue** plays a voice during an action. `from` and `to` are shares of the step, like `p`, so use the numbers your animations draw by. Cues belong to the action and not to one animation, so keep the timing of animations for the same action alike.
- `follow` plays along with something: `text` as it is typed, `paths` as they are visited, `output`, `agents`, `files`, or `also`. `pace` is an even beat of so many seconds, for things that keep coming, such as jumps. With `stretch`, the voice lasts as long as each of them. `into` starts it partway through each, such as when a coin pops out halfway through a visit.
- Give a cue several voices and they take turns. `climb` moves the pitch from hit to hit, and `every` keeps hits apart. Use all three: a sound that repeats exactly gets tiring fast.
- `bed` is one quiet voice under the whole film.

The full format is in [`sounds.schema.json`](../packages/schema/json/sounds.schema.json), and the built-in packs are complete examples: [`core`](../packages/pack-core/sounds.json), [`arcade`](../packages/pack-arcade/sounds.json), [`blueprint`](../packages/pack-blueprint/sounds.json), and [`terminal`](../packages/pack-terminal/sounds.json).

## Testing

`ekonte pack test` plays invented sessions through your pack: one with every action and several agents, one with almost no data, and a tiny one that fails, in each frame shape. It reports script errors, blocked requests, and text that is too small or too pale, and it draws one film twice to check that both are the same.

It cannot tell whether an animation looks good. Watch and listen to a render too.
