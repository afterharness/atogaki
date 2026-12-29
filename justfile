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

# Build this checkout and put `ekonte` on the PATH, in ~/.local/bin
install: build
    mkdir -p "{{bin}}"
    ln -sfn "{{justfile_directory()}}/packages/cli/bin/ekonte.js" "{{bin}}/ekonte"
    @"{{bin}}/ekonte" animations > /dev/null
    @echo "Installed {{bin}}/ekonte"

# Remove `ekonte` from ~/.local/bin
uninstall:
    rm -f "{{bin}}/ekonte"

# Copy the agent skills, for making videos and for writing packs, to Claude Code, Codex, OpenCode, and Pi
install-skill:
    @for dir in {{skills}}; do for skill in ekonte ekonte-pack; do mkdir -p "$dir/$skill" && cp "skills/$skill/SKILL.md" "$dir/$skill/SKILL.md" && echo "Installed $dir/$skill"; done; done

# Run the unit tests
test: build
    npm test

# Render every built-in pack in every size and check it
test-packs: build
    for pack in core arcade blueprint terminal; do node packages/cli/bin/ekonte.js pack test $pack || exit 1; done
