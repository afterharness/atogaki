# Making a pack

## Contents

- [Choose the smallest thing that does it](#choose-the-smallest-thing-that-does-it)
- [Steps](#steps)
- [Look at the pictures](#look-at-the-pictures)
- [Rules for the code](#rules-for-the-code)
- [When the test reports something](#when-the-test-reports-something)

## What a pack is

A pack is a folder with a `package.json`. It can bring a theme, animations, a world, and sounds, in any combination. Whatever it leaves out comes from the core pack, so make only what the user asked for.

Before you write anything, read the sections of [pack-api.md](pack-api.md) that the table names. It covers the whole API. The packs that the user has are complete examples: `atogaki pack guide` prints where their code is.

## Choose the smallest thing that does it

| The user wants | Make | Read in pack-api.md |
| --- | --- | --- |
| Other colors or fonts | Only a `theme.json`. No code | Themes |
| Another way to show reads, edits, commands, and so on | Animations | Animations |
| Another place for the film to happen in | A world, with animations that suit it | Worlds |
| Other sounds | A `sounds.json`. No code | Sounds |

## Steps

1. **Start** with `atogaki pack new <folder>`, in the user's project or wherever they want it. It writes an animation, a theme, and a `tsconfig.json` that knows the types of `@atogaki/stage`. Remove what you do not need, also from `atogaki` in `package.json`. For only a theme, delete `index.js`, `entry`, and `animations`.
2. **Write.** Keep these names the same: `name` in `package.json`, the `id` in `definePack`, and the first part of every animation's id. List every animation under `atogaki.animations`.
3. **Check the types**, if TypeScript is there: `npx tsc -p <folder>`.
4. **Test what you are working on**, and look at it. This takes seconds:

   ```sh
   atogaki pack test <folder> --animations my-pack/shockwave --size 1:1 --stills <pictures>
   ```

   Then open `<pictures>/shockwave-1x1.jpg` and judge it, as described below. Change, test, and look again until it is good.
5. **Test everything**, in all three frame shapes: `atogaki pack test <folder> --stills <pictures>`. It must end with 0 errors. Look at the sheets of the whole film, `film-16x9*.jpg`, `film-1x1*.jpg`, and `film-9x16*.jpg`, and at every animation in all shapes.
6. **Hand over.** Tell the user what you made and where the pictures are, and give them the command to try it on a session of theirs: `atogaki plan latest --pack <folder>`, `--with <folder>` to add its animations to another pack, or `--theme <folder>` for only its colors. To render a video for them, follow the steps in the skill's main page: the text on screen needs their approval first.

Put pictures in a temporary folder, not in the pack.

If they want to share the pack, read "Publish a pack" in [pack-api.md](pack-api.md). `atogaki pack build <folder>` tells what is still missing. Opening a pull request with it is their decision.

## Look at the pictures

The test finds errors, unreadable text, and frames that are not repeatable. It cannot tell whether something is good, or there at all: an animation that is invisible passes. So always open the pictures. An animation's sheet shows it at 10, 25, 40, 55, 70, and 90 percent, row by row. Ask of each:

- Can you tell what happens by the third picture? Most steps last only a second.
- Is there something to see in at least three of the six, or is it over in a blink?
- Does it start from the agent or the file it is about, and not from somewhere in between?
- Does it cover the file, the code, or the command that it is about?
- In 1:1 and 9:16, is everything inside the frame, and clear of the code panel in the lower half?
- In 9:16, is all text at least 220 pixels from the top, 400 from the bottom, and 108 from the sides? The apps that show such videos cover the rest.
- Does a failure look like one, and nothing else look like it?

For a theme, look at the film sheets: dark and light scenery both appear, files must stand out from the ground, and `good` and `bad` must not be confused.

## Rules for the code

- Compute every frame from what `draw` is given. Keep nothing between calls: no counters, no lists of particles, no caches of positions. Frames are drawn out of order, in several browsers at once.
- Take randomness only from `rng`, and call it equally often in every frame. `Math.random` and `Date.now` throw.
- Draw text from the session only with `write`, `tag`, `terminal`, or `diff`, and add no words of your own.
- Take colors from `theme.colors` and `scene.scenery`, never fixed ones, so that every theme works.
- Use positions from `file.view` and `agent`, and sizes from `frame`. Text goes in the safe part of the frame, see "Frame shapes" in [pack-api.md](pack-api.md). All three frame shapes and all worlds have to work.
- An animation for `edit` has to show the code: use `diff`, or end with `codeBeside(g, shot)`.
- Do not load anything from the network. Fonts and recordings are files in the pack or npm packages, with a license that allows use in videos.
- Import only `@atogaki/stage` and files in the pack's own folder. Files anywhere else are refused.

## When the test reports something

| It says | Do |
| --- | --- |
| `not_repeatable` | Something is kept between calls, or `rng` is called a different number of times. Compute it from `p` or `age` |
| `<id> failed: …` | The code threw at that moment. A `render` with this pack fails too |
| `never plays` | `when` or `needs` names something that the action does not have, or a value it never has |
| `hardly ever plays` | Lower `min` |
| `is missing from atogaki.animations`, `does not exist` | Make the list in `package.json` match the code |
| `the id of the pack is …` | Use the same name in `package.json` and `definePack` |
| `pale_theme`, `hard to read` | Move that color further from `panel` in lightness |
| `text is … px` | Use at least 20 px, or 24 for what matters |
| `can only use files in its own folder` | Copy the file into the pack |
| `hidden text is drawn with fillText` | Use `write` or a helper |

Fix the pack, and not the test. If you think that Atogaki itself is wrong, tell the user.
