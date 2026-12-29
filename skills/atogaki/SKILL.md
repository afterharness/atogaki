---
name: atogaki
description: Turn a coding agent session into a short video or GIF with the `atogaki` command line tool. Use when the user asks for a reel, video, GIF, demo, or recap of a coding session, a commit, or a pull request, or wants to plan, restyle, review, or render an Atogaki storyboard. To write a pack, theme, or animation, use the `atogaki-pack` skill instead.
---

# Atogaki

`atogaki` reads a saved session (Claude Code, Codex, OpenCode, Pi), picks the steps that matter, and renders them as one animated scene. There are no captions: everything on screen comes from the transcript. The opening and the ending also name the harness and the models that did the work.

Run `atogaki --help` for all options. If the command is missing, tell the user to run `just install` in the Atogaki repo.

## Make a video

1. **Plan.** It prints the steps, then the path of the storyboard on the last line. Keep that path and pass it to every later command.

   ```sh
   atogaki plan latest                  # newest session of the current folder
   atogaki plan <session id or file>
   atogaki plan latest --commit <sha>   # only the work behind one commit; good for pull requests
   ```

   Check that the steps are from the session the user means. `latest` can be the session you are in right now.

2. **Trim, if it helps.** Edit only the storyboard file, and only to choose:
   - Delete steps that are beside the point. Keep the first and the last, and keep a failure if you keep what fixed it.
   - Change `seconds`. Most steps suit about one second. Edits need two to five, so the code can be read as it streams in.
   - Put `"spotlight": true` on the one edit that mattered most.
   - Cut whole sentences from a long prompt.

   Never reword anything, add text, or change commands, output, code, numbers, or outcomes. Then run `atogaki validate <storyboard>`.

3. **Review.** Run `atogaki review <storyboard>`. Show the user the full list of strings and ask whether all of it is fine to publish. **Never approve on your own.** Approval is there because automatic redaction can miss things.

4. **Render**, once the user has said yes:

   ```sh
   atogaki review <storyboard> --approve <code>   # the code that review printed
   atogaki render <storyboard> --out reel.mp4
   ```

   Tell the user where the file is. It is also added to their library. Changing any text voids the approval: go back to step 3. Changing the look or the timing does not.

## Options

| Option | Effect |
| --- | --- |
| `--pack core` | A city that grows as files change (default) |
| `--pack arcade` | A platform game |
| `--pack blueprint` | A floor plan |
| `--pack terminal` | An editor with a file tree, tabs, and a shell |
| `--with <pack,...>` | Animations of other packs join in |
| `--animations <id,...>` | Choose animations, such as `core/scan`, `core/*`, or `'!core/quake'`; `atogaki animations` lists them |
| `--theme <name>` | Other colors: `dawn`, `night`, or those of any pack, such as `arcade` |
| `--cut teaser` / `standard` / `deep` | Length (`plan` only) |
| `--seed <number>` | A different mix of animations (`plan` only) |
| `--size 16:9` / `1:1` | Frame shape (`render`) |
| `--out <file>` | `.mp4`, or `.gif` for pull requests (`render`) |
| `--mute` | No sound (`render`). GIFs never have any |
| `--abstract` | Hides all names, code, and text |

Every pack has its own sounds, and they are on unless `--mute` is given. With `--with`, the sounds are still those of `--pack`.

The look can be changed at render time, so try packs without planning again: `atogaki render <storyboard> --pack terminal`.

Only use options the user asked for. The user's defaults are in `~/.atogaki/config.json`, under `style`.

## Rules

- Always pass a session to `plan`, and never run `atogaki` alone: that opens a menu.
- `atogaki preview` starts a server that keeps running. Leave it to the user.
- Render one video at a time. Each render already uses several processes.
- If Atogaki says that videos are not allowed for a repo, stop and pass on the reason. Do not change `.atogaki/policy.json` or the user's config to get around it.
- "Abstract mode" in the output means the repo is not known to be the user's own, so everything is hidden. Tell the user; adding their account to `accounts` in `~/.atogaki/config.json` is their decision.

## Packs

Packs by others work like the built-in ones: `--pack`, `--with`, and `--theme` also take an npm package or a folder. To write one, use the `atogaki-pack` skill.
