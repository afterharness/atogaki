#!/bin/sh
# Installs Atogaki, or updates it:
#
#   curl -fsSL https://atogaki.dev/install.sh | sh
#   curl -fsSL https://atogaki.dev/install.sh | sh -s -- 0.2.0    # one version
#
# The program goes to ~/.local/share/atogaki, with a copy of Node that only it
# uses, and the command to ~/.local/bin/atogaki. Nothing else is changed, and
# nothing needs sudo. To uninstall, delete those two.
#
# ATOGAKI_DOWNLOADS takes the place of the address of the releases, to test an
# archive before it is published. It can be a file:// address.

set -eu

# Everything is in functions, and the last line calls them, so that a download
# that breaks off runs nothing.

NODE_RELEASES=https://nodejs.org/dist/latest-v24.x
RELEASES=https://github.com/afterharness/atogaki/releases
MARK="# written by the atogaki installer"

say() { printf '%s\n' "$*"; }

fail() {
  printf 'atogaki: %s\n' "$*" >&2
  exit 1
}

has() { command -v "$1" >/dev/null 2>&1; }

fetch() {
  curl -fsSL --retry 2 -o "$2" "$1" || fail "could not download $1"
}

# Prints the platform in the words of Node's downloads, or stops when there is
# no Node or no Chrome for it.
platform() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "this installer is for macOS and Linux. On Windows, use it inside WSL" ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) fail "there is no version for $(uname -m) processors" ;;
  esac
  # A terminal that runs under Rosetta says x86_64 on an Apple processor.
  if [ "$os-$arch" = darwin-x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
    arch=arm64
  fi
  if [ "$os" = linux ] && { ldd --version 2>&1 || true; } | grep -qi musl; then
    fail "Alpine Linux and others with musl are not supported, because the Chrome that draws the videos does not run on it"
  fi
  say "$os-$arch"
}

# Stops unless the file has the SHA-256 sum.
verify() {
  if has sha256sum; then
    sum=$(sha256sum "$1")
  else
    sum=$(shasum -a 256 "$1")
  fi
  [ "${sum%% *}" = "$2" ] || fail "the download of $3 is damaged, or is not the file it should be. Nothing was changed"
}

install_node() {
  fetch "$NODE_RELEASES/SHASUMS256.txt" "$new/node.sums"
  line=$(grep -E "node-v[0-9.]+-$1\.tar\.gz\$" "$new/node.sums") || fail "nodejs.org has no Node for $1"
  sum=${line%% *}
  name=${line##* }
  say "Downloading Node (${name%.tar.gz}), which only Atogaki will use"
  fetch "$NODE_RELEASES/$name" "$new/node.tar.gz"
  verify "$new/node.tar.gz" "$sum" Node
  mkdir "$new/node"
  tar -xzf "$new/node.tar.gz" -C "$new/node" --strip-components 1
  rm "$new/node.tar.gz" "$new/node.sums"
}

install_program() {
  say "Downloading Atogaki"
  fetch "$1/atogaki.tar.gz" "$new/atogaki.tar.gz"
  fetch "$1/atogaki.tar.gz.sha256" "$new/atogaki.sum"
  read -r sum _ <"$new/atogaki.sum" || fail "the checksum of Atogaki is empty"
  verify "$new/atogaki.tar.gz" "$sum" Atogaki
  mkdir "$new/app"
  tar -xzf "$new/atogaki.tar.gz" -C "$new/app" --strip-components 1
  rm "$new/atogaki.tar.gz" "$new/atogaki.sum"
  say "Installing what it depends on"
  (
    cd "$new/app"
    PATH="$new/node/bin:$PATH" npm ci --cache "$new/cache" --omit=dev --ignore-scripts \
      --no-audit --no-fund --no-update-notifier --loglevel=error </dev/null >/dev/null
  ) || fail "npm could not install what Atogaki depends on. Nothing was changed"
  rm -rf "$new/cache"
}

write_launcher() {
  mkdir -p "$bin"
  cat >"$launcher.new" <<LAUNCHER
#!/bin/sh
$MARK
exec "$root/node/bin/node" "$root/app/packages/cli/bin/atogaki.js" "\$@"
LAUNCHER
  chmod 755 "$launcher.new"
  mv -f "$launcher.new" "$launcher"
}

clean() {
  rm -rf "$new"
  # Only there when the swap below was cut short.
  if [ -d "$old" ] && [ ! -d "$root" ]; then mv "$old" "$root"; fi
}

say_what_is_missing() {
  if ! has ffmpeg; then
    say ""
    say "Rendering also needs ffmpeg, which is not installed:"
    if has brew; then
      say "  brew install ffmpeg"
    elif has apt-get; then
      say "  sudo apt-get install ffmpeg"
    elif has dnf; then
      say "  sudo dnf install ffmpeg"
    elif has pacman; then
      say "  sudo pacman -S ffmpeg"
    else
      say "  https://ffmpeg.org/download.html"
    fi
  fi
  case ":$PATH:" in
    *":$bin:"*) ;;
    *)
      say ""
      say "$bin is not on your PATH. Add this line to your shell's settings, such as ~/.zshrc or ~/.bashrc:"
      say "  export PATH=\"$bin:\$PATH\""
      ;;
  esac
}

main() {
  [ -n "${HOME:-}" ] || fail "HOME is not set"
  for tool in curl tar grep uname; do has "$tool" || fail "$tool is needed to install Atogaki"; done
  has sha256sum || has shasum || fail "sha256sum or shasum is needed to check the downloads"
  target=$(platform)

  version=${1:-latest}
  version=${version#v}
  case "$version" in
    latest) downloads=$RELEASES/latest/download ;;
    [0-9]*.[0-9]*.[0-9]*) downloads=$RELEASES/download/v$version ;;
    *) fail "\"$version\" is not a version, such as 0.2.0" ;;
  esac
  downloads=${ATOGAKI_DOWNLOADS:-$downloads}

  share=$HOME/.local/share
  bin=$HOME/.local/bin
  root=$share/atogaki
  launcher=$bin/atogaki
  new=$share/.atogaki-new-$$
  old=$share/.atogaki-old-$$

  if [ -L "$launcher" ] || { [ -e "$launcher" ] && ! grep -qF "$MARK" "$launcher"; }; then
    fail "$launcher is not from this installer. Move it away, then run this again"
  fi

  mkdir -p "$share"
  mkdir "$new"
  trap clean EXIT
  trap 'exit 1' HUP INT TERM

  install_node "$target"
  install_program "$downloads"
  installed=$("$new/node/bin/node" "$new/app/packages/cli/bin/atogaki.js" --version) || fail "the new version does not start. Nothing was changed"

  if [ -d "$root" ]; then mv "$root" "$old"; fi
  mv "$new" "$root"
  rm -rf "$old"
  write_launcher

  say ""
  say "Atogaki $installed is installed. Run \`atogaki\` to make a video of a recent session."
  say_what_is_missing
}

main "$@"
