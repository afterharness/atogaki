bin := home_directory() / ".local/bin"

# Harnesses that share ~/.agents/skills: Codex, OpenCode, and Pi. Claude Code has its own folder.
skills := home_directory() / ".claude/skills" + " " + home_directory() / ".agents/skills"

# List the recipes
default:
    @just --list

# Install dependencies and compile every package
build:
    npm install --no-audit --no-fund
    npm run build

# Build this checkout and put `atogaki` on the PATH, in ~/.local/bin
install: build
    mkdir -p "{{bin}}"
    ln -sfn "{{justfile_directory()}}/packages/cli/bin/atogaki.js" "{{bin}}/atogaki"
    @"{{bin}}/atogaki" animations > /dev/null
    @echo "Installed {{bin}}/atogaki"

# Remove `atogaki` from ~/.local/bin
uninstall:
    rm -f "{{bin}}/atogaki"

# Copy this checkout's agent skill to Claude Code, Codex, OpenCode, and Pi
install-skill:
    @for dir in {{skills}}; do rm -rf "$dir/atogaki" && mkdir -p "$dir" && cp -R skills/atogaki "$dir/atogaki" && echo "Installed $dir/atogaki"; done

# Run the unit tests
test: build
    npm test

# Render every built-in pack in every size and check it
test-packs: build
    for pack in core arcade blueprint terminal; do node packages/cli/bin/atogaki.js pack test $pack || exit 1; done

# Check that pack code cannot send anything out while a film is rendered
test-network: build
    node scripts/test-network.mjs

# Make the files of a release in dist/release, without publishing them
release:
    scripts/release.sh

# Show what install.sh looks like, in a temporary home folder that is removed afterwards
preview-install:
    #!/bin/sh
    home=$(mktemp -d)
    trap 'rm -rf "$home"' EXIT
    HOME=$home sh install.sh
