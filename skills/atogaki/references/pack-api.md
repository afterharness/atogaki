# Writing a pack

## Contents

- [Start one](#start-one)
- [What the stage does for you](#what-the-stage-does-for-you)
- [How an animation is chosen](#how-an-animation-is-chosen)
- [Drawing](#drawing)
- [Worlds](#worlds)
- [Themes](#themes)
- [Sounds](#sounds)
- [Testing](#testing)

## What a pack is

A pack is an npm package or a folder. It can bring a theme, animations, a world, and sounds, in any combination. A theme is colors and fonts. An animation shows one kind of action, such as a file being read. A world is the place the whole film happens in. Whatever a pack leaves out comes from the core pack, so one animation, or a theme alone, is a useful start.

## Start one

```sh
atogaki pack new my-pack
atogaki pack test ./my-pack --stills pictures
```

The folder can be anywhere: Atogaki supplies `@atogaki/stage` when it bundles a pack, and the `tsconfig.json` in a new pack points at its types, so an editor or `tsc` can check your code. That file names a folder on your computer, so it stays out of git; run `atogaki pack new` in an empty folder to get another. The code can be JavaScript or TypeScript, with no build step.

A new pack has one animation:

```text
my-pack/
  package.json
  index.js
  theme.json
```

```json
{
  "name": "my-pack",
  "type": "module",
  "atogaki": {
    "entry": "index.js",
    "theme": "theme.json",
    "animations": { "run": ["shockwave"] }
  }
}
```

```js
import { defineAnimation, definePack, easeOut, fade, part, ring, terminal } from "@atogaki/stage";

const shockwave = defineAnimation({
  id: "my-pack/shockwave",
  handles: "run",
  when: { ok: false },
  draw(g, { p, out, data, agent, scene, theme }) {
    const k = part(p, 0.3, 0.9);
    ring(g, agent, 700 * easeOut(k), 28 * (1 - k), fade(theme.colors.bad, (1 - k) * (1 - out)));
    terminal(g, scene, data.command, part(p, 0, 0.25), { alpha: 1 - out });
  },
  affect: ({ p }) => ({ shake: 14 * part(p, 0.3, 0.34) * (1 - part(p, 0.36, 0.7)) }),
});

export default definePack({ id: "my-pack", name: "My pack", animations: [shockwave] });
```

The name in `package.json`, the `id` of the pack, and the first part of every animation's id have to be the same. Use the pack on its own, next to others, or only for its colors:

```sh
atogaki plan latest --pack ./my-pack
atogaki plan latest --pack arcade --with ./my-pack
atogaki plan latest --pack terminal --theme ./my-pack
```

All parts of `atogaki` are optional: `entry`, `theme`, `sounds`, and `animations`. A pack that is only a theme has just that:

```json
{ "name": "sunset", "atogaki": { "theme": "theme.json" } }
```

`atogaki.animations` in `package.json` lists your animations by action. Pack code never runs in Node, so this is how `atogaki animations` and `--animations` know them. The pack test reports a list that is out of date.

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

Among those that fit, more specific ones are likelier and repeats are avoided. The choice depends only on the storyboard's seed. The data of every action is described in [`storyboard.schema.json`](https://github.com/afterharness/atogaki/blob/main/packages/schema/json/storyboard.schema.json).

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
- Show the state each file has: `born`, `seen`, `heat`, `fresh`, and `bad`. Their meaning is documented in [`scene.ts`](https://github.com/afterharness/atogaki/blob/main/packages/stage/src/scene.ts).
- `scene.steps` has every step with its time, for things that stay after a step is over, such as a command history.
- `arrange` moves files as new ones appear, and `scroll` is for a world that is one fixed picture with a list of files in it. [`pack-terminal/src/screen.ts`](https://github.com/afterharness/atogaki/blob/main/packages/pack-terminal/src/screen.ts) uses both.
- `course` plans the way through the whole film at once, for a world in which everybody keeps moving. It is given every step and every visit with its time, and returns functions of time for where agents, files, and the camera are. The stage then leaves all three to it.
- `board` sets a part of the frame aside for code. A panel beside a file would slide away in a world that moves.
- `crew` is the overview that is on screen while two or more subagents work. Without it, the stage draws a strip along the top. `room` says how many pixels it needs at the top of the frame, which panels, tags, and the camera then keep clear of, and `draw` shows `crew.members`: what each is doing now, everything it has done, and its lines. `crewStrip` takes another backing for its cells, and `crewCells`, `crewEntry`, `crewSign`, and `crewTrack` are the parts to build your own from. `member.color` is also the `color` of that agent, so use it for both.
- `travel: "hop"` makes agents jump from file to file, and `hover` keeps them above.

[`pack-core/src/city.ts`](https://github.com/afterharness/atogaki/blob/main/packages/pack-core/src/city.ts) is a complete example of a world that stands still. The arcade pack has one that moves: [`course.ts`](https://github.com/afterharness/atogaki/blob/main/packages/pack-arcade/src/course.ts) turns the timeline into a level, and [`level.ts`](https://github.com/afterharness/atogaki/blob/main/packages/pack-arcade/src/level.ts) draws it.

## Themes

Use `scene.theme.colors` and `scene.scenery` instead of fixed colors, and your pack works with every theme. `scenery` moves from the theme's `start` to its `finish` over the film.

A theme is a JSON file with no code, so any theme can be used with any pack. `--theme` takes `dawn`, `night`, the name of a pack that has a theme, such as `arcade`, or the path of a pack or a theme file. A pack brings its own with `"theme": "theme.json"` in `package.json`.

| | |
| --- | --- |
| `id` | Its name, which `--theme` also knows while the pack is in use |
| `start`, `finish` | The scenery at both ends of the film: `sky`, `horizon`, `ground`, and `line` |
| `colors.panel` | Behind all text. `onPanel`, `mutedOnPanel`, `agent`, `look`, `good`, and `bad` are drawn on it, and need a contrast of at least 4.5 |
| `colors.agent`, `look` | The agent and its light; reading and searching |
| `colors.good`, `bad` | Added lines and passing checks; removed lines and failing ones |
| `colors.files` | One color per folder, starting over when there are more folders |
| `fonts` | `display` for the opening prompt, and `code` for everything else, which has to be monospaced |
| `files` | A font file for each family and weight. Text is drawn in the weights 500 and 800 |

Colors are written as `#rrggbb`. Font files are npm paths, such as `@fontsource/silkscreen/files/silkscreen-latin-400-normal.woff2`, or paths from the folder of the theme, such as `./fonts/mine.woff2`. The full format is in [`theme.schema.json`](https://github.com/afterharness/atogaki/blob/main/packages/schema/json/theme.schema.json), and [`pack-arcade/theme.json`](https://github.com/afterharness/atogaki/blob/main/packages/pack-arcade/theme.json) is an example.

## Sounds

A pack can bring sounds as JSON, named in `package.json` as `"sounds": "sounds.json"` next to `entry`. It has no code: the renderer makes the soundtrack from the description. A film uses the sounds of its main pack, not of those that join in. A pack without any gets those of the core pack.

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

The full format is in [`sounds.schema.json`](https://github.com/afterharness/atogaki/blob/main/packages/schema/json/sounds.schema.json), and the built-in packs are complete examples: [`core`](https://github.com/afterharness/atogaki/blob/main/packages/pack-core/sounds.json), [`arcade`](https://github.com/afterharness/atogaki/blob/main/packages/pack-arcade/sounds.json), [`blueprint`](https://github.com/afterharness/atogaki/blob/main/packages/pack-blueprint/sounds.json), and [`terminal`](https://github.com/afterharness/atogaki/blob/main/packages/pack-terminal/sounds.json).

## Testing

```sh
atogaki pack test ./my-pack --stills pictures                                    # everything
atogaki pack test ./my-pack --animations my-pack/shockwave --size 1:1 --stills pictures  # one animation, in seconds
```

The test plays invented sessions through your pack, in each frame shape: one in which every animation of yours plays once, whatever its conditions, one with every action and several agents, one with almost no data, one with all text hidden, and a tiny one that fails. It also tries your pack in the themes `dawn` and `night`, and your theme on the built-in worlds. It draws two films a second time in another order, to check that frames do not depend on each other.

It reports errors that your code throws, conditions that no step can meet, blocked requests, colors and text that are hard to read, and lists that are out of date. A `render` with a pack that throws fails too, instead of leaving you with a broken video.

It cannot tell whether an animation looks good, or whether there is anything to see at all. `--stills` saves pictures for that: a sheet per animation that shows it at 10, 25, 40, 55, 70, and 90 percent, and sheets of a whole film. Then watch and listen to a render too.

A coding agent with the `atogaki` skill can write a pack for you. It knows how to test one and what to look for in the pictures.
