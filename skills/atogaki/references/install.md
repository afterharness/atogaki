# Installing Atogaki

Atogaki runs on macOS and Linux, on arm64 and x64. Ask the user before you run any of this.

## The command

```sh
curl -fsSL https://atogaki.dev/install.sh | sh
```

It needs no `sudo`, and brings its own copy of Node. The program goes to `~/.local/share/atogaki`, and the command to `~/.local/bin/atogaki`. If the shell does not find it afterwards, `~/.local/bin` is not on the PATH: call it by its full path for now, and tell the user which line to add to their shell's settings.

- **Update:** run the same command again.
- **One version:** `curl -fsSL https://atogaki.dev/install.sh | sh -s -- <version>`
- **Uninstall:** `rm -rf ~/.local/share/atogaki ~/.local/bin/atogaki`. The user's library and settings are in `~/.atogaki`; leave that folder alone.

## ffmpeg

Rendering needs `ffmpeg` on the PATH. Check with `ffmpeg -version`. On macOS, `brew install ffmpeg` gets it, and on Debian and Ubuntu, `sudo apt install ffmpeg`.

## The first render

It downloads a headless Chrome, once, so it takes longer than later ones and needs the network. On a bare Linux server, Chrome may miss system libraries; the error names them.

## When something goes wrong

| It says | Do |
| --- | --- |
| `spawn ffmpeg ENOENT` | Install ffmpeg |
| `no saved sessions found` | There is no session on this computer for an agent that Atogaki reads. Pass the path of a session file |
| `videos are not allowed here` | The repo's or the user's policy forbids it. Pass on the reason and stop |
| `Abstract mode` | The repo is not known to be the user's own. See the rules in the skill |
| `Not approved` | The user has to read the list and agree first. Never approve for them |
| `~/.local/bin/atogaki is not from this installer` | Something else is there, such as a link to a checkout. Ask the user before you move it |
