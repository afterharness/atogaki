# `atogaki`

Short-form content produced by your coding agents.

> [!WARNING]
> Atogaki is in development. Commands, file formats, and the pack API can still change between versions, so a new release may break storyboards and packs made with an older one.

An *atogaki* (後書き) is the afterword that a Japanese author writes once the story is done. This tool makes one for a finished coding agent session: it draws a storyboard of what happened, then renders it as a 10 to 60 second video.

The video is one scene that changes as the transcript plays. It opens with the prompt. Then the repo itself is the set: files are buildings that light up when they are read and grow when they are edited, the agent flies between them, and a failing test takes the power out. There are no captions. Every word on screen is from the session: the prompt, commands, code, and file names, and a credit for the harness and the models that did the work.

No model is needed, nothing is uploaded, and nothing is rendered until you have approved every word on screen.

The documentation is at [atogaki.dev](https://atogaki.dev).

## Get started

### With your coding agent

The best way to use Atogaki is through the agent that did the work. It knows which parts of a session mattered, so it can pick the steps for you. Give it the skill:

```sh
npx skills add afterharness/atogaki -g
```

Then ask for what you want, in Claude Code, Codex, OpenCode, Pi, Copilot CLI, Antigravity, Cursor, or Grok Build:

> Make a short video of this session.

The agent offers to install the `atogaki` command if it is missing, plans the video, and trims it. Then it shows you every word that will be on screen, and renders only once you agree. The same skill can restyle a video, or make a theme or animation of your own.

#### MCP server

The skill is all that most people need. If you would rather give your agent tools than commands, there is an MCP server too. It is an add-on that does not come pre-installed with Atogaki, and nothing uses it until you add it to your agent:

```sh
atogaki mcp install                                          # download the add-on
claude mcp add --scope user atogaki -- atogaki mcp           # let Claude Code use it
```

Its tools can only leave steps and sentences out and change timing and looks, so an agent cannot reword anything with them. You approve the text on a page on your own computer. See [how it works](https://atogaki.dev/mcp/), also for Codex, OpenCode, and Pi. `atogaki mcp remove` deletes it.

### On the command line

```sh
curl -fsSL https://atogaki.dev/install.sh | sh
```

This works on macOS and Linux. It brings its own copy of Node, needs no `sudo`, and writes only to `~/.local/share/atogaki` and `~/.local/bin/atogaki`. To uninstall, delete those two.

Rendering also needs [`ffmpeg`](https://ffmpeg.org/download.html), such as from `brew install ffmpeg` or `sudo apt install ffmpeg`. The first render downloads a pinned headless Chrome. There is none for Linux on arm64, so [use Chromium](https://atogaki.dev/install/#chrome) there.

```sh
atogaki                       # pick a session, choose the look, review the text, get a video
```

It asks for everything on one screen: how much to show, the length, the world and its colors, the animations, the shape, the format, and where the file goes. Every question has an answer already, so press Tab and Enter to leave it all as it is. The options below work here too, and fill in their answers: `atogaki --pack arcade --size 1:1`.

Or step by step:

```sh
atogaki plan latest           # writes a storyboard and prints its steps
atogaki preview               # opens it in a browser and reloads on edits
atogaki review                # lists every string that will appear
atogaki render                # writes the video
```

To update:

```sh
atogaki update                # get the latest version
atogaki update --check        # only see if there is one
```

With version 0.3.0 or older, run the installer again instead. What is new in each version is in the [changelog](https://atogaki.dev/changelog/).

## Choose what it shows

| Option | Effect |
| --- | --- |
| `--cut teaser` / `standard` / `deep` | Length |
| `--commit <sha>` | Only the work behind one commit |
| `--size 16:9` / `1:1` / `9:16` | Frame shape: wide, square, or upright for Shorts, Reels, and TikTok |
| `--out reel.gif` | A small GIF, for pull requests |
| `--mute` | No sound |

## Choose how it looks

A pack brings a world and a set of animations for each kind of action.

| `--pack` | World |
| --- | --- |
| `core` | A city. Folders are blocks, files are buildings, and the sun rises as the work gets done |
| `arcade` | A side scrolling game. Files are blocks to hit, every edit is a stretch of obstacles, enemies, or lava to get across, a failing test lets a boss in until the tests pass, and commits are checkpoints |
| `blueprint` | A floor plan. Files are rooms, filled in line by line |
| `terminal` | An editor with a file tree, tabs, and a shell. Subagents get their own windows |

While several subagents are at work, every pack keeps an overview of all of them on screen: how many lines each has changed, whether it is done, and, where there is room, what it is doing. The film itself follows one of them at a time, or two side by side when there are only two, so that their code can be read.

Every pack has its own sounds. The city has mallets, wind, and thunder, the platform game has the beeps of an old console, the floor plan has pencil strokes and a rubber stamp, and the editor has keystrokes and scans. `--mute` leaves them out.

### Get more packs

These four come with Atogaki. More are in the [gallery](https://atogaki.dev/gallery/), made by anyone who wants to:

```sh
atogaki pack                                       # look through them all, and install some
atogaki pack search                                # what is published
atogaki pack install <name>                        # into ~/.atogaki/packs
atogaki pack list                                  # what you have and where, and what you could install
atogaki pack update                                # newer versions of all of them
atogaki pack remove <name>
```

They live in [`atogaki-packs`](https://github.com/afterharness/atogaki-packs), where every version is reviewed before it is published. Installing one runs nothing. A pack's code only runs in the page that draws the video, can only read its own files, and has no network while it renders.

### Mix them

Animations are chosen separately, and work in any world. The sounds stay those of the `--pack`:

```sh
atogaki animations                                 # list them all, by action
atogaki plan latest --with arcade                  # the city, with arcade animations joining in
atogaki plan latest --animations core/scan,core/callout  # only this way to read, and this way to edit
atogaki plan latest --animations '!core/quake'     # everything but this one
atogaki plan latest --seed 7                       # a different mix
```

A list only limits the actions it mentions. A step with no animation left still changes the scene, just more quietly. `--theme` changes the colors of any world: `dawn`, `night`, or those of any pack, such as `arcade`.

### Open cold

A cold open is a little over a second before the first prompt that makes people want to see the rest: a shadow behind a door, a train in a tunnel, a power cut. Videos have none unless you ask for one. Every pack has some of its own:

```sh
atogaki plan latest --open any                     # one that suits the video
atogaki plan latest --pack hacker --open hacker/door
atogaki render --open none                         # without it again
```

To keep a look, put it in `~/.atogaki/config.json`:

```json
{ "style": { "pack": "core", "with": ["arcade"], "animations": ["!core/quake"], "theme": "night" } }
```

### Make your own

A theme is one JSON file, and an animation is one function. Both work in every world, and a pack can bring either, or a world and sounds of its own.

```sh
atogaki pack new my-pack                           # an animation and a theme to start from
atogaki pack test ./my-pack --stills pictures      # checks it, and shows how it looks
atogaki plan latest --with ./my-pack               # joins in with the city
atogaki plan latest --pack terminal --theme ./my-pack    # only its colors
```

The [guide to packs](https://atogaki.dev/packs/) explains all of it. A coding agent with the [skill](skills/atogaki/SKILL.md) can do it for you. To share a pack, [add it to `atogaki-packs`](https://github.com/afterharness/atogaki-packs/blob/main/CONTRIBUTING.md), or send someone the file that `atogaki pack build` makes.

## Edit the cut

The storyboard is plain JSON. Edit it by hand and run `atogaki validate`, or let your coding agent do it: with the skill installed, it picks the steps that matter and leaves the approval to you.

Every state of a storyboard that you planned, edited, or rendered is kept as a version, so planning again never loses an edit:

```sh
atogaki history               # lists the versions
atogaki history --diff 1,3    # shows what changed between two
atogaki restore 1             # goes back to one, and keeps what was there
atogaki restore reel.mp4      # goes back to the storyboard of a video
```

## The library

Every video you render is added to a library in `~/.atogaki/library.json`, with its storyboard, its look, and a poster. Add videos made earlier from a folder, or one by one:

```sh
atogaki library add reels
```

## Which agents it reads

| Agent | Source | Tested on |
| --- | --- | --- |
| Claude Code | `~/.claude/projects` | Real sessions |
| Codex | `~/.codex/sessions`, 2025 and 2026 formats | Real sessions |
| OpenCode | Version 2 database, or an exported version 1 JSON file | Real sessions (database), fixture (export) |
| Pi | `~/.pi/agent/sessions`, format version 3 | Fixtures written from its documentation |
| Copilot CLI | `~/.copilot/session-state` | A real session of version 1.0.129, sessions of versions 1.0.65 to 1.0.103 that other projects published, and a fixture |
| Antigravity | `conversations` and `brain` in `~/.gemini/antigravity*`, of the CLI, the app, and the editor | A real session of version 1.6.7 of the CLI, and fixtures |
| Cursor | The editor's database, the CLI's `~/.cursor/chats`, and transcripts in `~/.cursor/projects` | Real sessions of 2025 and one published session of 2026 (editor), a real session of December 2026 (CLI), and fixtures |
| Grok Build | `~/.grok/sessions`, and the databases in `~/.grok/agent-host*` of the app and of version 2 of the CLI | Fixtures written from the source of its CLI, and two published sessions (`sessions`), fixtures (databases) |

Cursor became Grok Build on November 30, 2026. Chats from before that are listed as Cursor, and newer ones as Grok Build.

Sessions are only ever read. Atogaki's own files live in `~/.atogaki`.

## What stays private

**Redaction** happens before anything is written to disk: keys, tokens, passwords, connection strings, high-entropy strings, email addresses, home folder paths, your git name, and any names you list. The model's reasoning is never stored, only how long it took. Automatic redaction can miss things, which is why `render` stops until you approve the text. Changing the text voids the approval.

**Policy** decides how much of a repo may appear. Put it in `.atogaki/policy.json`:

```json
{ "policy": "abstract", "blocklist": ["Project Falcon"] }
```

- `public` shows code, file names, and prompts.
- `abstract` hides all of them, and turns the work into light and signs of an invented script. Only counts, file types, outcomes, and the name of the harness are real.
- `deny` allows no video.

Without a file, everything is shown, whoever owns the repo: abstract mode is only ever on when you ask for it, here or with `--abstract`. Your own `~/.atogaki/config.json` can also set a `policy`, which can only make things stricter.

**The network** is only used to download things: Chrome before the first render, packs when you list, search for, install, or update them, the MCP add-on when you run `atogaki mcp install`, and Atogaki itself when you run `atogaki update`. It never looks for updates on its own. The browser that renders a video has no network at all, so a pack cannot send your session anywhere. `atogaki preview` opens in your own browser, where the page itself blocks requests and navigation. A pack that sets out to get around that could, so preview only with packs you trust.

**The MCP server**, if you add it, runs on your computer and uploads nothing. What its tools return goes to your agent, and so to the company behind its model, as everything that an agent reads does. That is redacted text, and code only when the agent asks for all on-screen text or looks at frames. Sessions of other folders are only listed when it asks for that folder.

## How it works

```text
session file → capture + redact → session.jsonl → director → storyboard.json → stage → HyperFrames → video
```

| Package | Role |
| --- | --- |
| `schema` | Session, storyboard, theme, and sound formats, with JSON Schemas in `packages/schema/json` |
| `adapters` | One reader per agent, plus redaction |
| `director` | Scores a session, picks its steps, and sets the pace |
| `stage` | Runs in the page: tracks files, agents, and camera, and picks animations. Public API for packs |
| `pack-core` | The city, and the animations that every film falls back on. The other packs are in [`atogaki-packs`](https://github.com/afterharness/atogaki-packs) |
| `packs` | Installs published packs, and finds those on this computer |
| `render` | The only code that knows about HyperFrames |
| `library` | The list of rendered videos, in `~/.atogaki/library.json`, and their posters |
| `cli` | The `atogaki` command. In a terminal it draws with Ink, from `src/ui`. Anywhere else it prints the plain lines of `src/plain.ts`, which scripts and coding agents read. The MCP server is in `src/mcp` |

[`examples`](examples) holds storyboards made from the sessions that built this repo; try `atogaki render examples/redaction.json`.

## Development

You need Node 22.19 or newer, `ffmpeg`, and [`just`](https://just.systems).

```sh
just install                  # builds, and links `atogaki` in ~/.local/bin to this checkout
just install-skill            # copies this checkout's skill to your coding agents
just test                     # unit tests
just test-packs               # renders the core pack in every size and checks it
just test-network             # checks that pack code cannot send anything out of a render
just release                  # makes the files of a release, without publishing them
```

Before a release, `just pin-packs` takes the newest `arcade`, `blueprint`, and `terminal` along, and `just test-published` tests every published pack with this checkout. Run the second one after any change to `stage` or to the formats of packs, too. If packs made before the change cannot work any more, raise `PACK_API` in `packages/schema/src/pack.ts`.

The MCP SDK is only a development dependency. What `atogaki mcp install` downloads is locked in `packages/cli/addon`. To raise the SDK's version, change it in `packages/cli/package.json` and in `addon/package.json`, and run `npm install --package-lock-only` in a copy of `addon` outside of this repo; a test checks that both have the same.

To work on a published pack, clone `atogaki-packs` next to this checkout.

`just install` takes the place of an installed `atogaki`. Run it again after pulling changes. To go back to a released version, run `atogaki update --force`. It replaces only the link in `~/.local/bin`, not the checkout.

## License

Atogaki is open source under the [MIT License](LICENSE), and every pack under a license of its own. Two things it uses have terms of their own.

Sounds are synthesized from a description in the pack, except for the keystrokes, which are cut from a recording that comes with HyperFrames ([Pixabay Content License](https://pixabay.com/service/license-summary/)). The timeline is driven by [GSAP](https://gsap.com/standard-license), which is free to use but not open source: read its terms before you redistribute this project.
