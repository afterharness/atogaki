# Writing a pack

<!-- The pages about packs on atogaki.dev are made from this file: each part under a "##" is a page there. After a change here, run `npm run sync-guide` in atogaki-site. The examples are tested by packages/cli/test/guide.test.ts. -->

## Contents

- [Write a pack](#write-a-pack)
- [Animations](#animations)
- [Cold opens](#cold-opens)
- [Worlds](#worlds)
- [Themes](#themes)
- [Sounds](#sounds)
- [Test a pack](#test-a-pack)
- [Publish a pack](#publish-a-pack)

## Write a pack

A pack is a folder with any combination of these parts.

| Part | What it is | Code |
| --- | --- | --- |
| [Theme](#themes) | Colors and fonts | None, one JSON file |
| [Animations](#animations) | Visual effects for actions such as a file read | One function each |
| [Cold opens](#cold-opens) | A striking second before the film begins | One function each |
| [World](#worlds) | Scene layout and agent movement | A few functions |
| [Sounds](#sounds) | Sound effects and timing | None, one JSON file |

The core pack supplies whatever yours leaves out, so you can start with just one animation or theme.

### Start one

```sh
atogaki pack new my-pack
atogaki pack test ./my-pack --stills pictures
```

`pack new` creates a working example. `pack test` checks it and saves sample frames in `pictures`.

```text
my-pack/
  package.json     names the pack and its parts
  index.js         one animation
  theme.json       colors and fonts
  tsconfig.json    lets your editor check the code
  .gitignore
```

Write JavaScript or TypeScript. The folder can be anywhere: Atogaki supplies `@atogaki/stage` when it bundles a pack, so there's no install or build step. The generated `tsconfig.json` points at the types on your computer and stays out of Git. To generate a fresh copy, run `atogaki pack new` in an empty folder.

### The manifest

Declare the pack's contents in the `atogaki` field of `package.json`.

```json
{
  "name": "my-pack",
  "version": "0.1.0",
  "type": "module",
  "atogaki": {
    "api": 5,
    "entry": "index.js",
    "theme": "theme.json",
    "animations": { "run": ["shockwave"] }
  }
}
```

| Field | |
| --- | --- |
| `api` | The version of the pack API that it was made for, which is 5. An older Atogaki then asks for an update, instead of drawing something broken. Packs made for versions 1 to 4 still work |
| `entry` | The module with the world and the animations |
| `theme` | The JSON file with the colors and fonts |
| `sounds` | The JSON file with the sounds |
| `animations` | The names of your animations, by action |
| `openings` | The names of your cold opens, each with a few words on what it looks like |

Include at least one of `entry`, `theme`, or `sounds`. A theme needs only the following manifest.

```json
{ "name": "sunset", "atogaki": { "theme": "theme.json" } }
```

Pack code runs in the page that draws the video, and never in Node. The CLI reads `animations` from the manifest to know your effects without running your code. `atogaki pack test` catches mismatches.

> Keep three names the same: `name` in `package.json`, the `id` in `definePack`, and the first part of every animation's id.

A pack can only use files in its own folder, in its manifest as well as in its imports, and it has no network.

### Use it

```sh
atogaki plan latest --pack ./my-pack                     # on its own
atogaki plan latest --pack arcade --with ./my-pack       # next to another
atogaki plan latest --pack terminal --theme ./my-pack    # only its colors
```

Start the path of a folder with `./`, `../`, or `/`, to tell it from the name of an installed pack.

### Learn from others

```sh
atogaki pack guide
```

This prints where this guide is on your computer, and the code of every pack you have. Installed packs are readable source, so you can copy one and change it. Change its name too, in all three places. The sources are also on GitHub: [the city](https://github.com/afterharness/atogaki/tree/main/packages/pack-core/src), which is the core pack, and [all published packs](https://github.com/afterharness/atogaki-packs/tree/main/packs).

A coding agent with the [Atogaki skill](https://atogaki.dev/coding-agent/) can write a pack for you. It knows how to test one, and what to look for in the pictures.

## Animations

This animation sends a ring out from the agent when a command fails:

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

The stage tracks file sizes, agent activity, camera position, and lighting, whether or not an animation plays. Your animation only draws the moment on top: the beam, the sparks, the code. Ask where a file is instead of deciding it, and the same effect works in every world.

### When it plays

| Field | An animation can play a step when |
| --- | --- |
| `handles` | It is the step's action: `prompt`, `read`, `search`, `edit`, `run`, `web`, `commit`, `spawn`, or `end` |
| `when` | The step's data has these values, such as `{ ok: false }` |
| `needs` | Each of these lists, such as `lines` or `output`, has something in it |
| `min` | The step lasts at least this many seconds |
| `spotlight` | With `true`, the step is the turning point of the film. The animation then goes first |
| `abstract` | With `true`, the film is in [abstract mode](#abstract-mode), where the animation goes before others. With `false`, it is not |

Among those that fit, Atogaki favors specific matches and avoids repeats. The choice depends only on the storyboard's seed and the ids of its steps, so it is repeatable. A step can also name the animation it wants. See the [action reference](https://atogaki.dev/storyboard/#actions) for the available fields.

### Drawing

The stage calls `draw(g, shot)` once per frame with a canvas context and the current shot. Coordinates are in screen pixels, for a frame whose shorter side has 1080 of them. See [frame shapes](#frame-shapes).

| In the shot | |
| --- | --- |
| `p` | Progress of the step, from 0 to 1 |
| `out` | 0 during the step, then up to 1 over the next third of a second. Fade out with it |
| `age`, `seconds` | Seconds since the step began, and how long it lasts |
| `data` | What happened: the command, the changed lines, the file names |
| `visits` | The files of this step in order, each as `{ file, p }` with its own progress |
| `agent` | Position and speed of the active agent |
| `scene` | Everything else: all files, all agents, the camera, the light, and `crew`, the subagents that are at work together |
| `theme`, `frame` | Colors and fonts, and the size of the frame with its safe part |
| `rng` | Seeded random number generator |

`file.view` is where a file is on screen right now, as `x`, `y`, `w`, and `h`.

Most steps last about a second. Have the effect readable by `p = 0.4`. Edits that show code last two to five seconds. Finish streaming the code by `p = 0.8`, and leave the rest for reading.

Two more fields change how it is drawn. `affect` shakes the camera by a number of pixels, or darkens the scene from 0 to 1. `under: true` draws below the files.

### Frame shapes

A video is wide, square, or upright.

| `frame.size` | Pixels | `frame.safe`, the part for text |
| --- | --- | --- |
| `16:9` | 1920 × 1080 | All of it |
| `1:1` | 1080 × 1080 | All of it |
| `9:16` | 1080 × 1920 | 864 × 1300, from 108 pixels at the left and 220 at the top |

Shorts, Reels, and TikTok lay their own text and buttons over an upright video. So fill the whole frame with the scene, and keep everything that has to be read or recognized in the safe part. The text helpers already do. For what you place yourself, `safeArea(frame, margin)` is the safe part as a box that also stays `margin` pixels away from the edges of the frame, and `safeBottom(frame, margin)` is its lower edge. Write `safeBottom(frame, 60)` where you would write `frame.height - 60`.

In a square or upright frame, code goes below its file instead of beside it. Ask for that with `frame.width > frame.height`, and not with the name of a shape. An upright frame has enough room to show both without covering the file.

### Abstract mode

In abstract mode, the prompt, the code, and all names are hidden. The text helpers then draw the signs of an invented, moving script, so your animations work without changes. The counts, the file types, the kind of command, and how it went are still real.

A panel of signs is not much to look at, though. Set `abstract: false` on animations that are about reading, and make others with `abstract: true` that turn the change into something that happens: signs that rain into the file, a wall that is drawn, a part that is mended. Use `glyph` for the signs, and `data.added` and `data.removed` to decide how much goes on. Edits last one to two and a half seconds.

If you leave `abstract` out, the animation plays in both. When all animations for an action have `abstract: false`, the core pack steps in.

### Helpers

All of these come from `@atogaki/stage`.

| Text | |
| --- | --- |
| `write(g, scene, text, x, y, style)` | One line of text |
| `tag(g, scene, text, at, style)` | A small label with a backing |
| `terminal(g, scene, command, typed, options)` | A command at the bottom of the safe part of the frame |
| `diff(g, scene, lines, at, typed, options)` | Changed lines on a panel, streaming in |
| `codeBeside(g, shot)` | The code of an edit, next to its file |
| `panel`, `besideFile` | How large the panel of `diff` will be, and a place for it |
| `safeArea`, `safeBottom`, `keepInside` | Where text may go in this [frame shape](#frame-shapes), and a box moved to be inside of that |
| `typeOnly(text)` | The text with hidden file names cut down to their type, such as `.ts  +64`. `tag` and the title of `diff` do this by themselves |

| Shapes and light | |
| --- | --- |
| `ring(g, at, radius, width, color)` | A circular outline |
| `glow(g, at, radius, color, strength)` | A soft light |
| `glyph(g, at, size, key, color)` | One sign of the script of abstract mode. Any whole number is a `key` |
| `arc(a, b, k, lift)` | A point on a flight path from `a` to `b` |
| `fade(color, alpha)`, `mix(a, b, amount)` | A color with transparency, and a blend of two |

| Timing | |
| --- | --- |
| `part(p, from, to)` | Progress of one part of the step, from 0 to 1 |
| `easeOut`, `easeInOut`, `easeBack` | Easing functions for motion |
| `pulse(p)` | Up to 1 and back down |

### Rules

**Use the text helpers.** `write`, `tag`, `terminal`, and `diff` draw an invented script for hidden text in [abstract mode](#abstract-mode), and stay inside the frame. Add no words of your own: use only text from the session.

**Show the changed lines.** An edit can have up to 48 lines, and all of them should be seen. `diff` wraps long lines and scrolls along with the writing. If your effect doesn't display the code itself, call `codeBeside(g, shot)` at the end of `draw`. In abstract mode, where there is nothing to read, it draws nothing.

**Compute each frame independently.** Frames render in parallel and out of order, so derive everything from the shot and keep nothing between calls. The stage resets `rng` for each frame, so make the same number of calls at every value of `p`. Calls to `Math.random` and `Date.now` throw errors, and there is no network.

**Leave room for the credit.** The stage names the harness and its models at the bottom of the frame during the opening prompt, and further up at the end, so that there is room for numbers below it. Its lower edge is at `safeBottom(frame, 60)` in the opening, and at `safeBottom(frame, 0) - 140` at the end.

**Use theme colors.** Read `theme.colors` and `scene.scenery` instead of using fixed colors, so your animation adapts to each theme.

**Stay in your part of the frame.** When two agents edit at once, `scene.board` is the part that yours gets. `diff`, `panel`, and `besideFile` go by it already. If you place a panel yourself, check for it. `codeLane(frame, scene.inset, lane, of)` says which parts all of them get, for effects that have to keep clear of the others.

## Cold opens

A cold open is a little over a second of something striking before the first prompt, to make people want to see the rest. Most are a scene from the world of the pack that the film itself does not have, such as the door of a vault as it opens. Others are about a moment of the film. People [ask for one](https://atogaki.dev/looks/#cold-opens), as films have none by themselves. A pack without any gets those of the city.

This one cuts the picture into strips that slide back into place:

```js
import { defineOpening, definePack, easeOut, headline } from "@atogaki/stage";

const strips = defineOpening({
  id: "my-pack/strips",
  alone: true,
  draw(g, shot) {
    const { p, frame, picture, rng } = shot;
    const high = frame.height / 12;
    for (let y = 0; y < frame.height; y += high) {
      const away = rng.between(-400, 400) * (1 - easeOut(p));
      g.drawImage(picture, 0, y, frame.width, high, away, y, frame.width, high);
    }
    headline(g, shot, { shade: "#000000" });
  },
  affect: ({ p }) => ({ shake: 16 * (1 - p), lens: { zoom: 1.2 + 0.1 * p } }),
});

export default definePack({ id: "my-pack", name: "My pack", animations: [], openings: [strips] });
```

List it in the manifest with a few words on what it looks like, which people see when they choose one: `"openings": { "strips": "The picture falls into strips" }`.

Before `draw`, the stage draws a later moment of the film, in slow motion: a failure that the film gets past, the turning point, or the result. Your opening goes on top, and can cover all of it. Then comes a hard cut to the first prompt, so there is nothing to fade out.

| In the shot | |
| --- | --- |
| `p`, `age`, `seconds` | As in an [animation](#drawing) |
| `words` | What to write in large: the error, the name of the file, or the lines that changed |
| `note` | What goes below it in small, such as the command that failed. It can be empty |
| `kind` | `failure`, `change`, or `result` |
| `tone` | The color that goes with it |
| `at` | Where it happens on screen |
| `picture` | The film underneath, to draw parts of it somewhere else |
| `step` | The step that is shown, with its data |
| `scene`, `frame`, `theme`, `rng` | As in an animation |

`headline(g, shot, options)` writes the words as large as they fit, with the note below them. `fitText` only finds the size and the lines, for words that you draw in your own way. In [abstract mode](#abstract-mode), both work with hidden text, as long as you draw it with `write`.

`vignette(g, frame, at, color, strength)` lets the edges of the frame sink into the dark, which keeps the eye in one place.

`affect` can shake the camera and darken the scene, as in an animation. It can also hold a `lens` over the whole picture, which works in every world: `zoom` closes in, on the place of the moment or on `at`, and `turn` tilts it, in radians. With `alone: true`, the animation of the step stays away, and only the world is underneath.

### What makes a good one

- **Show one thing, and let it happen.** A last pin that is lifted into place says more in a second than three effects do. Build up to something, and cut right after it.
- **Start with the best frame.** The first frame is the cover of the video wherever it is shared, so begin in the middle of the action.
- **Do without words if you can.** An error message means little to people who do not know the code. If you use the words of the moment, have them readable in the first frame, and expect anything from three long lines to one short name.
- **Do not flash more than three times a second.** Faster flashes can cause seizures.
- **Add no words of your own**, as everywhere else. What `words` and `note` say is part of the text that people approve.

## Worlds

A world defines the setting for the entire video. The stage supplies the state of files and agents. Your world decides where to draw each file and how it looks as it changes.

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

export default definePack({ id: "my-pack", name: "My pack", world, animations: [] });
```

| Part | |
| --- | --- |
| `layout` | Gives every file a place once, in units of your choosing. `file.group` tells which folder it is in |
| `box` | The space that a file takes at a number of lines. The camera and all animations go by it |
| `zoom` | The closest and the widest view, in screen pixels per unit |
| `backdrop` | Fills the frame before the camera is applied. Draws in screen pixels |
| `ground` | What lies under the files, in your units. Optional |
| `files` | The files, in your units |
| `agent` | One agent, in screen pixels |

Follow the [drawing rules](#rules). Compute each frame from the scene and use theme colors. The colors in `scene.scenery` move from the theme's `start` to its `finish` over the course of the video.

### The state of a file

Use these fields to show how a file changes. All values range from 0 to 1 except `lines` and `fresh`.

| | |
| --- | --- |
| `born` | 0 until a file that the session creates appears, then 1 |
| `seen` | 0 for a file that nobody has looked at, 1 for a known one |
| `heat` | 1 while an agent is at it, cooling down afterwards. `touch` tells whether it was a `read` or an `edit` |
| `bad` | 1 while a failing check points at it |
| `lines` | How long it is right now, moving smoothly while an edit plays |
| `fresh` | Lines gained in the latest edit, fading to 0 |

`scene.light` rises from 0 to 1 over the video and drops while a check is failing. For things that stay after a step is over, such as a command history, use `scene.steps`, which has every step with its time.

### What the film is busy with

`scene.phase` tells what kind of work is going on, so a world can change along with it: dim the lights while the agent looks around, or start the machines when it checks its work.

| `scene.phase.name` | The agent is |
| --- | --- |
| `explore` | Finding its way: reading, searching, and running checks before it has changed anything |
| `change` | Changing the code |
| `verify` | Seeing whether the change worked |
| `ship` | Committing it |

`scene.phase.age` is the number of seconds since the phase began. An animation finds the phase of its own step in `step.phase`.

To move from one phase to the next, use `phaseShares`. It tells how present each of the four is, from 0 to 1, so that one fades out while the other fades in:

```js
import { phaseShares } from "@atogaki/stage";

const { explore, verify } = phaseShares(scene, { fade: 0.6, least: 2 });
```

| Option | |
| --- | --- |
| `fade` | Seconds in which one phase gives way to the next. 0.4 if you leave it out |
| `least` | Shortest time in seconds that a phase has to last to count. The one before it goes on instead |

Half of all phases are over within two seconds, as a check or a commit often takes less than one. Let only small things react to each of them, such as a lamp on a machine. Give everything large a `least` of about 2, or the picture flickers. A `course` can ask for any moment with `phaseShares({ steps: plan.steps, t })`.

Storyboards planned before Atogaki 0.7.0 have no phases, and neither does the time before the first step that has one. Always check for it, as in `scene.phase?.name === "verify"`, and never write the name of a phase on screen.

### How agents move

By default, agents fly from file to file. `travel: "hop"` makes them jump, and `hover` keeps them a distance above the files.

### Worlds that move

Use these optional parts to control layout and motion.

| Part | |
| --- | --- |
| `arrange` | Moves files as new ones appear |
| `scroll` | For a world that is one fixed picture with a list of files in it. Its margins are counted from the safe part of the frame |
| `course` | Plans the way through the whole film at once, for a world in which everybody keeps moving. It is given every step and every visit with its time, and returns functions of time for where agents, files, and the camera are |
| `board` | Sets a part of the frame aside for code, so that a panel does not slide away with the world |

### Several subagents

When several subagents are active, the stage shows their progress in a strip at the top of the frame. Implement `crew` to replace it.

- `room(frame, count)` says how many pixels it needs at the top of the frame, counted from the edge. Panels, tags, and the camera keep clear of them. In an upright frame, begin at `frame.safe.y`. `scene.inset` is the same number while a team is at work, and `frame.safe.y` at other times.
- `draw(g, scene, crew)` shows `crew.members`: what each is doing now, everything it has done, and the lines it has changed.

A film follows up to six subagents, and some of them can join later than others. With three or more, its steps play one at a time. In a square or upright frame, the cells of `crewStrip` are then only 46 pixels high instead of 84, with the lines added at the right end, so keep your backing clear of that.

Use `member.color` to match each entry to its agent, which has the same `color`. Give `crewStrip` another backing for its cells, or build your own strip from `crewCells`, `crewEntry`, `crewSign`, and `crewTrack`.

### Examples

- [`city.ts`](https://github.com/afterharness/atogaki/blob/main/packages/pack-core/src/city.ts) is a complete world with a fixed layout.
- [`screen.ts`](https://github.com/afterharness/atogaki-packs/blob/main/packs/terminal/src/screen.ts) in the terminal pack uses `arrange` and `scroll`.
- [`course.ts`](https://github.com/afterharness/atogaki-packs/blob/main/packs/arcade/src/course.ts) in the arcade pack turns the timeline into a level, and [`level.ts`](https://github.com/afterharness/atogaki-packs/blob/main/packs/arcade/src/level.ts) draws it.
- [`scene.ts`](https://github.com/afterharness/atogaki/blob/main/packages/stage/src/scene.ts) documents every type on this page.

## Themes

A theme is a JSON file with no code, so any theme works with any pack. Edit the one that `atogaki pack new` makes, or start with this example.

```json
{
  "id": "sunset",
  "start": { "sky": "#11152b", "horizon": "#2b2a55", "ground": "#232748", "line": "#5a62a0" },
  "finish": { "sky": "#8fc3d6", "horizon": "#f7dcb4", "ground": "#e8dcc3", "line": "#7d7466" },
  "colors": {
    "panel": "#12162a",
    "onPanel": "#f4f1e8",
    "mutedOnPanel": "#9aa3c7",
    "agent": "#ffb52e",
    "look": "#59d0f0",
    "good": "#5fe39b",
    "bad": "#ff6b57",
    "files": ["#f3efe4", "#e07a53", "#3f8f8b", "#e9b949"]
  },
  "fonts": { "display": "JetBrains Mono", "code": "JetBrains Mono" },
  "files": [
    { "family": "JetBrains Mono", "weight": 500, "file": "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2" },
    { "family": "JetBrains Mono", "weight": 800, "file": "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-800-normal.woff2" }
  ]
}
```

Pass the JSON file or its pack to `--theme`.

```sh
atogaki render --theme ./sunset.json
atogaki render --pack terminal --theme ./my-pack
```

### Colors

Colors are written as `#rrggbb`.

| | |
| --- | --- |
| `start`, `finish` | The surroundings at both ends of the film: `sky`, `horizon`, `ground`, and `line`. They change from one to the other as the work goes on |
| `colors.panel` | Behind all text |
| `colors.onPanel`, `mutedOnPanel` | Text, and quieter text |
| `colors.agent` | The agent and its light |
| `colors.look` | Reading and searching |
| `colors.good` | Added lines and passing checks |
| `colors.bad` | Removed lines and failing checks |
| `colors.files` | One color per folder. They start over when there are more folders |

`atogaki pack test` checks that `onPanel`, `mutedOnPanel`, `agent`, `look`, `good`, and `bad` each have a contrast ratio of at least 4.5:1 against `panel`.

### Fonts

`fonts.display` is for the opening prompt. `fonts.code` is for everything else, and has to be monospaced.

List a font file for each family and weight in `files`. Atogaki uses weights 500 and 800. Use a path in the pack, such as `./fonts/mine.woff2`, or an npm path. Check that the font's license permits use in videos, and passing it on if you publish the pack.

The full format is in [`theme.schema.json`](https://github.com/afterharness/atogaki/blob/main/packages/schema/json/theme.schema.json).

## Sounds

Define your sounds in a JSON file and register it in `package.json` with `"sounds": "sounds.json"`. It has no code: the renderer makes the soundtrack from the description. A film uses the sounds of its main pack and not of those that join in, and those of the core pack if the main one has none.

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
    "buzz": {
      "room": 0.3,
      "layers": [{ "wave": "saw", "hz": 140, "to": 90, "decay": 0.4 }]
    }
  },
  "cues": {
    "edit": [{ "voice": "key", "follow": "text", "from": 0.1, "to": 0.84 }],
    "run": [{ "voice": "buzz", "when": { "ok": false }, "from": 0.45 }]
  }
}
```

### Voices

A voice defines a reusable sound.

| Field | |
| --- | --- |
| `layers` | Up to eight waves or bursts of noise on top of each other. `wave` is `sine`, `triangle`, `square`, `saw`, or `noise` |
| `takes` | Moments cut from recordings, instead of layers or as well. Every hit plays another one |
| `vary` | Makes every hit a little different in `pitch` and `gain` |
| `room` | How much of it echoes, from 0 to 1 |

For sounds that are hard to synthesize, such as keystrokes, try a recording.

```json
{ "takes": [{ "file": "./keys.wav", "from": 0.45, "seconds": 0.08 }] }
```

`file` is a path inside the pack or an npm path. Check that its license allows use in videos.

### Cues

A cue plays a voice during an action.

| Field | |
| --- | --- |
| `voice` | A voice, or a list of voices that take turns |
| `when` | Values that the step's data must have |
| `from`, `to` | When it plays, as shares of the step, like `p` in an [animation](#drawing) |
| `follow` | Plays along with something: `text` as it is typed, `paths` as they are visited, `output`, `agents`, `files`, or `also` for files that change in the background. `pace` is an even beat |
| `pace` | Seconds between two beats of `follow: "pace"` |
| `into` | Starts the voice partway through each thing it follows, such as when a coin pops out halfway through a visit |
| `stretch` | Holds the voice for as long as each of them lasts |
| `every` | The least number of seconds between two hits |
| `climb` | Semitones for one hit after another |
| `space`, `enter`, `erase` | Other voices for spaces, ends of lines, and removed lines in typed text |
| `gain`, `pan` | How loud it is, and where, from −1 on the left to 1 on the right |

Cues follow actions, not animations. If you write several animations for the same action, align their timing so the same cue stays in sync with each one.

A sound that repeats exactly gets tiring fast. Give the cue several voices, shift the pitch with `climb`, and space out hits with `every`. Text that starts with a space is most of the text, so a quiet voice for `space` makes the typing nearly silent. Leave `space` out unless spaces should sound different.

The sounds of a [cold open](#cold-opens) are under `openings`, by its name: `"openings": { "strips": [{ "voice": "buzz" }] }`. Its cues work like the others, with `when` about the step that is shown. They are heard with that opening, also in a film of another pack.

`bed` is one quiet voice under the whole film: `"bed": { "voice": "wind", "gain": 0.5 }`.

The full format is in [`sounds.schema.json`](https://github.com/afterharness/atogaki/blob/main/packages/schema/json/sounds.schema.json). These packs are complete examples: [core](https://github.com/afterharness/atogaki/blob/main/packages/pack-core/sounds.json), [arcade](https://github.com/afterharness/atogaki-packs/blob/main/packs/arcade/sounds.json), [blueprint](https://github.com/afterharness/atogaki-packs/blob/main/packs/blueprint/sounds.json), and [terminal](https://github.com/afterharness/atogaki-packs/blob/main/packs/terminal/sounds.json).

## Test a pack

```sh
atogaki pack test ./my-pack --stills pictures
```

For quick feedback, test one animation or cold open in one frame shape. This takes seconds.

```sh
atogaki pack test ./my-pack --animations my-pack/shockwave --size 1:1 --stills pictures
```

By default, `pack test` checks the current folder.

### What it does

The test plays your [cold opens](#cold-opens) with every kind of moment, and then six invented sessions, in all three [frame shapes](#frame-shapes). One plays each of your animations once, whatever its conditions, and with hidden text if it is only for abstract mode. Another has every action and several agents. The other four have almost no data, only hidden text, a team of six subagents, and a short failure. It also tries your pack in the themes `dawn` and `night`, and your theme on the worlds that come with Atogaki. Two films are drawn again in another order, to catch frames that depend on each other.

The summary counts errors and warnings. Any error sets the exit status to 1. A `render` with a pack that throws fails too, instead of leaving you with a broken video.

### Look at the pictures

An invisible animation can pass the test. Use `--stills` to save contact sheets of the full video and of each animation. An animation's sheet shows it at 10%, 25%, 40%, 55%, 70%, and 90%. That of a cold open has a failure, a change, and a result, each at 0%, 20%, 50%, and 85%.

- Can you recognize the action by the third frame?
- Is the effect visible in at least three of the six frames?
- Can you still read the file, code, or command behind the effect?
- In the square and upright versions, does the effect fit inside the frame and stay clear of the code?
- In the upright version, is everything to read in the [safe part](#frame-shapes)?
- Can you distinguish a failure from a successful run?
- Would the first frame of a cold open make you want to watch the video?

Finally, render a real session and watch it with sound to check the timing.

### What it reports

| Message | What to do |
| --- | --- |
| `not_repeatable` | Derive state from `p` or `age` and call `rng` the same number of times per frame |
| `my-pack/shockwave failed: …` | Fix the exception in the animation before rendering |
| `never plays` | Check that the action supplies the fields and values required by `when` and `needs` |
| `hardly ever plays` | Lower `min` |
| `is missing from atogaki.animations`, or `atogaki.openings` | Add it to the list in `package.json` |
| `the id of the pack is …` | Use the same name in `package.json` and `definePack` |
| `pale_theme`, `hard to read` | Increase the contrast against `panel` |
| `text is … px` | Use at least 20 px for labels and 24 px for key text |
| `hidden text is drawn with fillText` | Use `write` or another [text helper](#helpers) |
| `can only use files in its own folder` | Copy the file into the pack |

## Publish a pack

Published packs are in a public repo, [`atogaki-packs`](https://github.com/afterharness/atogaki-packs). Anyone can add one with a pull request. A maintainer reviews it, and once it is merged, it is in the [gallery](https://atogaki.dev/gallery/) and everyone can get it by name:

```sh
atogaki pack install my-pack
```

### What it needs

- A plain name: lowercase letters and digits, with single hyphens in between.
- `version`, `description`, `author`, and `license` in `package.json`, and a `LICENSE` file.
- Code that only imports `@atogaki/stage` and the pack's own files.
- Fonts and recordings whose licenses allow passing them on.
- A `pack test` that ends with 0 errors.

[CONTRIBUTING.md](https://github.com/afterharness/atogaki-packs/blob/main/CONTRIBUTING.md) has the steps, and what the review looks at.

### Pass one on yourself

`pack build` puts a pack in one file, with the code as you wrote it and copies of its fonts and recordings. It checks everything in the list above that a program can check.

```sh
atogaki pack build ./my-pack --out dist
atogaki pack install dist/my-pack-0.1.0.tgz      # on the other computer
```

A folder works too: anyone who has it can use it by its path.
