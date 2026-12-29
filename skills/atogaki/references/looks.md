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

`--pack`, `--with`, and `--theme` also take packs by others: a folder, or the name of an npm package that is installed in the current folder.

## Options

| Option | For | Effect |
| --- | --- | --- |
| `--with <pack,...>` | `plan`, `render` | Animations of other packs join in. The sounds are still those of `--pack` |
| `--animations <id,...>` | `plan`, `render` | Choose animations, such as `core/scan`, `core/*`, or `'!core/quake'`. `atogaki animations` lists them. Only the actions it mentions are limited |
| `--theme <name>` | `plan`, `render` | Other colors: `dawn`, `night`, or those of any pack, such as `arcade` |
| `--abstract` | `plan`, `render` | Hides all names, code, and text |
| `--cut teaser` / `standard` / `deep` | `plan` | Length |
| `--seed <number>` | `plan` | A different mix of animations |
| `--size 16:9` / `1:1` | `render` | Frame shape |
| `--out <file>` | `render` | `.mp4`, or `.gif` for pull requests |
| `--mute` | `render` | No sound. GIFs never have any |

## Keep a look

The user's defaults are in `~/.atogaki/config.json`, under `style`. Change them only when the user asks:

```json
{ "style": { "pack": "core", "with": ["arcade"], "animations": ["!core/quake"], "theme": "night" } }
```
