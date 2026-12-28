# `ekonte`

Short-form content produced by your coding agents.

An *ekonte* is the storyboard an animation director draws before anything is animated. This tool draws one from a finished coding agent session, then renders it as a 15 to 60 second vertical video, cut like a trailer. It keeps the failure, the fix, and the result, and drops everything in between.

No model is needed, nothing is uploaded, and nothing is rendered until you have approved every word on screen.

## Get started

You need Node 22.19 or newer and `ffmpeg`. The first render downloads a pinned headless Chrome.

```sh
npm install
npm run build
npm link --workspace ekonte   # puts `ekonte` on your PATH

ekonte                        # pick a recent session, review the text, get a video
```

Or step by step:

```sh
ekonte plan latest            # writes a storyboard and prints the shot list
ekonte preview                # opens it in a browser and reloads on edits
ekonte review                 # lists every string that will appear
ekonte render                 # writes the video
```

## Choose what it shows

| Option | Effect |
| --- | --- |
| `--cut teaser` / `standard` / `deep` | Length and pacing |
| `--commit <sha>` | Only the work behind one commit |
| `--pack core` / `arcade` / `blueprint` | Scenes and look; also takes an npm package or a folder |
| `--theme sheet` / `night` | Colors and type, with any pack |
| `--size 9:16` / `1:1` / `16:9` | Frame shape |
| `--out reel.gif` | A small GIF, for pull requests |

The storyboard is plain JSON. Edit it by hand and run `ekonte validate`, or let your agent do it: `ekonte reel install claude-code` adds a `/reel` command that improves the wording and leaves the approval to you. It also works for `codex`, `opencode`, and `pi`.

## Which agents it reads

| Agent | Source | Tested on |
| --- | --- | --- |
| Claude Code | `~/.claude/projects` | Real sessions |
| Codex | `~/.codex/sessions`, 2025 and 2026 formats | Real sessions |
| OpenCode | Version 2 database, or an exported version 1 JSON file | Real sessions (database), fixture (export) |
| Pi | `~/.pi/agent/sessions`, format version 3 | Fixtures written from its documentation |

Sessions are only ever read. Ekonte's own files live in `~/.ekonte`.

## What stays private

**Redaction** happens before anything is written to disk: keys, tokens, passwords, connection strings, high-entropy strings, email addresses, home folder paths, your git name, and any names you list. The model's reasoning is never stored, only how long it took. Automatic redaction can miss things, which is why `render` stops until you approve the text. Changing the text voids the approval.

**Policy** decides how much of a repo may appear. Put it in `.ekonte/policy.json`:

```json
{ "policy": "abstract", "blocklist": ["Project Falcon"] }
```

- `public` shows code, file names, and prompts.
- `abstract` replaces all of them with bars and shapes, and keeps only counts and outcomes.
- `deny` allows no video.

Without a file, a repo is `public` only if every git remote belongs to one of your own accounts, which are read from `~/.ekonte/config.json` (`{"accounts": ["you"]}`) and the GitHub CLI's config. Everything else is `abstract`. Your own config can also set a `policy`, which can only make things stricter.

## How it works

```text
session file → capture + redact → session.jsonl → director → storyboard.json → stage → HyperFrames → video
```

| Package | Role |
| --- | --- |
| `schema` | Session and storyboard formats, with JSON Schemas in `packages/schema/json` |
| `adapters` | One reader per agent, plus redaction |
| `director` | Scores a session, picks its beats, and sets the pace |
| `stage` | Runs in the page: picks scenes and builds the timeline. Public API for packs |
| `pack-core`, `pack-arcade`, `pack-blueprint` | Scenes |
| `render` | The only code that knows about HyperFrames |
| `cli` | The `ekonte` command |

To make your own look, read [Writing a scene pack](docs/packs.md). [`examples`](examples) holds storyboards made from the sessions that built this repo; try `ekonte render examples/redaction.json`.

## Development

```sh
npm test                      # unit tests
ekonte pack test core         # renders a pack in every size and checks it
```

Videos are silent for now. They animate with [GSAP](https://gsap.com/standard-license), which is free to use but not open source: read its terms before you redistribute this project.
