---
name: atogaki
description: Turns a coding agent session into a short video or GIF with the `atogaki` command line tool, and makes packs that change how those videos look and sound. Use when the user asks for a reel, video, GIF, demo, or recap of a coding session, a commit, or a pull request; wants to plan, restyle, review, or render an Atogaki storyboard; wants to find or install packs; or wants their own theme, colors, animation, scene, or sound effects for Atogaki, or help with what `atogaki pack test` reports.
license: MIT
compatibility: Needs macOS or Linux, a shell, the atogaki command line tool, and ffmpeg.
---

# Atogaki

`atogaki` reads a saved session (Claude Code, Codex, OpenCode, Pi, Copilot CLI, Antigravity, Cursor, Grok Build), picks the steps that matter, and renders them as one animated scene. There are no captions: everything on screen comes from the transcript. The opening and the ending also name the harness and the models that did the work.

If the command is missing, or something it needs is, read [references/install.md](references/install.md). Ask the user before you install anything.

## What to read

| The user wants | Read |
| --- | --- |
| A video or a GIF | This page |
| Another look, shape, or length, a pack by someone else, or to keep a look for later | [references/looks.md](references/looks.md) |
| A theme, animation, scene, or sounds of their own | [references/making-packs.md](references/making-packs.md) first, then the parts of [references/pack-api.md](references/pack-api.md) that it names |
| To install or update Atogaki or its MCP add-on, or to get past an error | [references/install.md](references/install.md) |

`atogaki --help` lists every option. The documentation for people is at <https://atogaki.dev>; give the user a link to it when they want to read more.

## If you have Atogaki's own tools

Some users have added Atogaki's MCP server to their agent. If you have its tools, such as `plan_video` and `edit_storyboard`, use them instead of the commands on this page, and do not edit the storyboard file. They keep to the rules below by themselves: `request_approval` has the user approve the text, and `render_video` refuses anything else. The commands are still there for what has no tool, such as making packs.

Without the tools, the commands below do the same. Do not suggest the add-on to users who did not ask about it.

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
   - Put `"spotlight": true` on the one edit that mattered most, and on no other.
   - Cut whole sentences from a long prompt.

   Never reword anything, add text, or change commands, output, code, numbers, or outcomes. Then run `atogaki validate <storyboard>`, and fix what it reports.

3. **Review.** Run `atogaki review <storyboard>`. Show the user the full list of strings and ask whether all of it is fine to publish. **Never approve on your own.** Approval is there because automatic redaction can miss things.

4. **Render**, once the user has said yes:

   ```sh
   atogaki review <storyboard> --approve <code>   # the code that review printed
   atogaki render <storyboard> --out reel.mp4     # or reel.gif, for a pull request
   ```

   Tell the user where the file is. It is also added to their library. Changing any text voids the approval: go back to step 3. Changing the look or the timing does not.

## Change an earlier video, or go back

Every plan, edit, and render of a storyboard is kept as a version. When the user wants to change a video they made, or an edit was a mistake:

```sh
atogaki restore reel.mp4                       # go back to the storyboard of a video
atogaki history <storyboard>                   # list the versions
atogaki history <storyboard> --diff 2,5        # what changed between two
atogaki restore <number> <storyboard>          # go back to a version
```

`restore` prints the path of the storyboard on the last line, and keeps what was there before as a version. Then go on from step 2 above. Text that was approved before needs no new approval; if `render` asks for one, the user decides, as always. Videos rendered before Atogaki 0.6.0 have no storyboard to go back to.

To keep the animation of a step while you change the steps around it, set `"animation"` on it, such as `"core/scan"`. `atogaki animations` lists them.

## Rules

- Always pass a session to `plan`, and never run `atogaki` alone: that opens a menu.
- Only use options the user asked for.
- `atogaki preview` starts a server that keeps running. Leave it to the user.
- Render one video at a time. Each render already uses several processes.
- If Atogaki says that videos are not allowed for a repo, stop and pass on the reason. Do not change `.atogaki/policy.json` or the user's config to get around it.
- Films show code, names, and text unless the user asks for `--abstract`. If the repo looks like it belongs to someone else, such as an employer or a client, say so before the user approves the text, and mention `--abstract`.
- "Abstract mode" in the output means that a policy asks for it, and names the file. Tell the user; changing that file is their decision.
