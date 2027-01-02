# Looks, shapes, and lengths

The look can be changed at render time, so try packs without planning again: `atogaki render <storyboard> --pack terminal`. The approval stays valid, since the text is the same.

## Packs

A pack brings a world, a set of animations for each kind of action, and sounds.

| `--pack` | World |
| --- | --- |
| `core` | A city that grows as files change (default) |
| `arcade` | A platform game |
| `blueprint` | A floor plan |
| `terminal` | An editor with a file tree, tabs, and a shell |

`--pack`, `--with`, and `--theme` take `core`, any pack that `atogaki pack list` shows as included or installed, or the path of a folder. Those that it shows as available have to be installed first.

### Get more packs

Packs by others are published in a gallery at <https://atogaki.dev/gallery/>. When the user wants a look that none of the four has, search there before you make a new one:

```sh
atogaki pack search [word...]      # what is published
atogaki pack install <name>
atogaki pack update                # newer versions of all that are there
atogaki pack remove <name>
```

A pack is code from someone else. Tell the user its name and author, and ask before you install it. Give them the link to the gallery if they want to see it move first.

## Options

| Option | For | Effect |
| --- | --- | --- |
| `--with <pack,...>` | `plan`, `render` | Animations of other packs join in. The sounds are still those of `--pack` |
| `--animations <id,...>` | `plan`, `render` | Choose animations, such as `core/scan`, `core/*`, or `'!core/quake'`. `atogaki animations` lists them. Only the actions it mentions are limited |
| `--theme <name>` | `plan`, `render` | Other colors: `dawn`, `night`, or those of any pack, such as `arcade` |
| `--open <id>` | `plan`, `render` | Opens cold, with a second from the world of the pack before the first prompt: `any`, one by its name, such as `core/power-cut`, or `none`. Films have none unless the user asks. `atogaki animations` lists them |
| `--abstract` | `plan`, `render` | Hides all names, code, and text. The film then shows the work as light and invented signs |
| `--cut teaser` / `standard` / `deep` | `plan` | Length |
| `--seed <number>` | `plan` | A different mix of animations |
| `--size 16:9` / `1:1` / `9:16` | `render` | Frame shape: wide, square, or upright. Use `9:16` for YouTube Shorts, Instagram Reels, and TikTok |
| `--out <file>` | `render` | `.mp4`, or `.gif` for pull requests |
| `--mute` | `render` | No sound. GIFs never have any |

## Keep a look

The user's defaults are in `~/.atogaki/config.json`, under `style`. Change them only when the user asks:

```json
{ "style": { "pack": "core", "with": ["arcade"], "animations": ["!core/quake"], "theme": "night" } }
```
