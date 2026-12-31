# Installing Atogaki

Atogaki runs on macOS and Linux, on arm64 and x64. Ask the user before you run any of this.

## The command

```sh
curl -fsSL https://atogaki.dev/install.sh | sh
```

It needs no `sudo`, and brings its own copy of Node. The program goes to `~/.local/share/atogaki`, and the command to `~/.local/bin/atogaki`. If the shell does not find it afterwards, `~/.local/bin` is not on the PATH: call it by its full path for now, and tell the user which line to add to their shell's settings.

- **Update:** `atogaki update`. With `--check`, it only tells whether there is a newer version. If it says `unknown command "update"`, the version is 0.3.0 or older: run the installer again. This skill is updated separately, with `npx skills update`.
- **One version:** `curl -fsSL https://atogaki.dev/install.sh | sh -s -- <version>`
- **Uninstall:** `rm -rf ~/.local/share/atogaki ~/.local/bin/atogaki`. The user's library, settings, and installed packs are in `~/.atogaki`; leave that folder alone. The downloaded Chrome is in `~/.cache/hyperframes`, which other tools that use HyperFrames share.

## ffmpeg

Rendering needs `ffmpeg` on the PATH. Check with `ffmpeg -version`. On macOS, `brew install ffmpeg` gets it, and on Debian and Ubuntu, `sudo apt install ffmpeg`.

## Chrome

The first render downloads a headless Chrome, once, so it takes longer than later ones and needs the network.

There is no such Chrome for Linux on arm64. Install the system's own, such as with `sudo apt install chromium`, and name it in every shell that renders:

```sh
export HYPERFRAMES_BROWSER_PATH="$(command -v chromium)"
```

A bare Linux server on x64 may lack libraries that Chrome needs. Installing the same package brings them along.

## The MCP add-on

Only when the user asks for it. It gives an agent tools for making videos, does not come with Atogaki, and needs 0.6.0 or newer:

```sh
atogaki mcp install    # download it into ~/.atogaki/mcp
```

Nothing uses it until the user adds it to their agent. Show them the command for theirs, and let them decide:

| Agent | Command |
| --- | --- |
| Claude Code | `claude mcp add --scope user atogaki -- atogaki mcp` |
| Codex | `codex mcp add atogaki -- atogaki mcp` |
| OpenCode | `opencode mcp add --global atogaki -- atogaki mcp` |
| Pi | `pi mcp add atogaki -- atogaki mcp` |

The tools are there in the next session. `atogaki mcp remove` deletes the add-on; the agent's own settings have to be changed back separately.

## When something goes wrong

| It says | Do |
| --- | --- |
| `spawn ffmpeg ENOENT` | Install ffmpeg |
| `.cache can be changed by another user account` | `~/.cache` was there already, and the user's group may write to it. With the user's consent, run `chmod go-w ~/.cache` |
| `pack "…" not found` | See "Get more packs" in [looks.md](looks.md) for how to get a published pack. The path of a folder has to start with `./` |
| `it was made for a newer Atogaki` | Run `atogaki update` |
| `it was made for an older Atogaki` | Run `atogaki pack update <name>`. If there is no newer version, the pack does not work any more |
| `the MCP server is an add-on` or `the MCP add-on belongs to another version` | The user's agent is set up to use the add-on. Run `atogaki mcp install`, with their consent |
| `could not reach afterharness.github.io` | The list of published packs needs the network. Packs that are installed do not |
| `no saved sessions found` | There is no session on this computer for an agent that Atogaki reads. Pass the path of a session file |
| `videos are not allowed` | The repo's or the user's policy forbids it. Pass on the reason and stop |
| `Abstract mode` | The policy file that it names asks for it. See the rules in the skill |
| `planned in abstract mode` | The storyboard has no text to show any more. Run `atogaki plan` for the session again |
| `could not check it for a policy` | The session's folder was deleted. Ask the user whether its code may be shown |
| `Not approved` | The user has to read the list and agree first. Never approve for them |
| `~/.local/bin/atogaki is not from this installer` | Something else is there, such as a link to a checkout. Ask the user before you move it |
| `this atogaki was built from a checkout` | The user probably works on Atogaki. Tell them, and never use `--force` unless they ask for it |
