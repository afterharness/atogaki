# Writing a scene pack

A pack is an npm package or a folder with scenes in it. A scene shows one kind of action, such as a failing test or an edit. Whatever a pack does not cover is played by the core pack, so one scene is a useful start.

## A pack with one scene

```text
my-pack/
  package.json
  index.js
```

```json
{
  "name": "my-pack",
  "type": "module",
  "ekonte": { "entry": "index.js" }
}
```

```js
import { definePack, defineScene, letters, text, type } from "@ekonte/stage";

const verdict = defineScene({
  id: "my-pack/verdict",
  handles: "shell",
  when: { ok: true },
  level: "quiet",
  seconds: { min: 1.5, ideal: 3, max: 8 },
  build: (beat, { seconds }) => ({
    panel: "dark",
    html: `<div class="cmd">${letters(beat.data.command)}</div><div class="yes">Yes.</div>`,
    timeline(tl, $) {
      type(tl, $(".cmd .ch"), 0, seconds * 0.3);
      tl.fromTo($(".yes"), { scale: 0 }, { scale: 1, duration: 0.3 }, seconds * 0.4);
    },
  }),
});

export default definePack({
  id: "my-pack",
  name: "My pack",
  scenes: [verdict],
  sceneCss: `
    .cmd { font: 500 38px/56px var(--font-code) }
    .yes { font: 400 220px/1 var(--font-display); color: var(--good-on-dark) }
  `,
});
```

Test it, then use it:

```sh
ekonte pack test ./my-pack
ekonte plan latest --pack ./my-pack
```

The folder can be anywhere: Ekonte supplies `@ekonte/stage` when it bundles a pack. The package is not on npm yet, so for editor support, keep your pack in this repo's `packages` folder.

## How a scene is chosen

A scene can play a beat when all of these hold:

- `handles` is the beat's action: `open`, `prompt`, `read`, `search`, `edit`, `shell`, `net`, `agents`, or `payoff`.
- `when` matches the beat's data, for example `{ ok: false }`.
- `needs` is present in the data: `hunks`, `others`, `output`, `paths`, `keywords`, `hits`, or `status`.
- The beat lasts at least `seconds.min`.
- `level` is not above the beat's level. Hard sessions reach `rich`, easy ones stay `quiet`.

Level is a ceiling, so **give every action you care about a `quiet` scene**. Otherwise short sessions use the core pack for it. Among the scenes that fit, richer and more specific ones are likelier, and repeats are avoided. The choice depends only on the storyboard's seed.

The data of every action is described in [`storyboard.schema.json`](../packages/schema/json/storyboard.schema.json).

## Drawing

Every scene draws on the same 764 × 552 canvas. The stage scales it for each frame shape and keeps it clear of the buttons that apps put over a video.

- Escape everything that comes from a session with `text()`, or `letters()` if you want to type it out. Both also draw hidden text as bars, which is all abstract mode needs from you.
- Keep code at 36 px or larger. `codeSize(lines)` returns the largest size that fits, as a CSS variable named `--code`.
- Use `data-fit="40"` on an element with a fixed size to shrink its text to fit, down to 40 px.
- Mark pure decoration with `data-layout-ignore`, so the tests do not report it.
- Styles in `sceneCss` apply to your own scenes only. Styles in `css` apply to the whole film: use them for `.panel`, `.caption`, and your world.

## Motion

`timeline(tl, $, around)` receives a GSAP timeline that starts when the beat starts, and `$` to find elements on the canvas. `around` gives you the canvas, its panel, and the whole cell. `type`, `roll`, and `shake` cover typing, counting, and impact.

Animate in shares of `seconds`, because the director decides how long a beat lasts. Have everything a viewer must read in place by about 60% of it. If your timeline runs longer than the beat, it is sped up to fit.

A render has to come out the same every time:

- Take randomness from the `rng` you are given. `Math.random` and the clock throw an error.
- Do not load anything from the network. The page blocks it.
- Start from CSS or `fromTo`, not from `tl.set(…, 0)`, for anything that must be hidden before the beat starts.

## Themes and worlds

Use the theme's variables instead of fixed colors: `--paper`, `--ink`, `--light`, `--dark`, `--on-dark`, `--muted`, `--accent`, `--good`, `--bad`, their `-on-dark` versions, and `--font-display`, `--font-body`, `--font-code`. Your pack then works with every theme.

A pack can bring its own theme as JSON, named in `package.json` as `"ekonte": { "entry": "…", "theme": "theme.json" }`. Font files are npm paths, such as `@fontsource/archivo/files/archivo-latin-600-normal.woff2`, or paths inside the pack. See [`pack-arcade/theme.json`](../packages/pack-arcade/theme.json).

`world(film)` draws what surrounds the scenes: a `backdrop`, a camera `move` between beats, and a `timeline` for anything that spans the film. [`pack-blueprint/src/world.ts`](../packages/pack-blueprint/src/world.ts) uses all three.

## Testing

`ekonte pack test` plays invented sessions through your pack, with full data and with almost none, in all three frame shapes. It reports script errors, blocked requests, overflowing or unreadable text, and weak contrast, and it renders one film twice to check that both are the same. Errors fail the test; warnings are for you to judge.

It cannot tell whether a scene looks good, and it skips everything marked `data-layout-ignore`. Watch a render too.
