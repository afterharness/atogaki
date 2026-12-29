#!/bin/sh
# Installs Atogaki, or updates it:
#
#   curl -fsSL https://atogaki.dev/install.sh | sh
#   curl -fsSL https://atogaki.dev/install.sh | sh -s -- v0.2.0    # one version
#
# The program goes to ~/.local/share/atogaki, with a copy of Node that only it
# uses, and the command to ~/.local/bin/atogaki. Nothing else is changed, and
# nothing needs sudo. To uninstall, delete those two. Everything it prints goes
# to stderr.
#
# ATOGAKI_DOWNLOADS takes the place of the address of the releases, to test an
# archive before it is published. It can be a file:// address.
#
# ATOGAKI_FORCE=1 replaces a command at ~/.local/bin/atogaki that is not from
# this installer, such as a link to a checkout. `atogaki update --force` sets it.

set -eu

NODE_RELEASES=https://nodejs.org/dist/latest-v24.x
RELEASES=https://github.com/afterharness/atogaki/releases
MARK="# written by the atogaki installer"

# setup_style sets the colors and glyphs. Color, the spinner, and the progress
# bar are only for a terminal without NO_COLOR, so logs stay plain. The colors
# are those of afterharness.com, or the closest of the 256 that every terminal
# has. The glyphs are ASCII unless the locale is UTF-8.
setup_style() {
  interactive=0
  accent="" badge="" bold="" ok="" warn="" err="" dim="" reset="" shades=""
  if [ -t 2 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
    interactive=1
    esc=$(printf '\033')
    case "${COLORTERM:-}" in
      truecolor | 24bit)
        accent="${esc}[38;2;255;114;71m"
        badge="${esc}[1;38;2;21;17;15;48;2;255;114;71m"
        shades="2;207;58;18 2;217;69;29 2;226;80;39 2;236;92;50 2;245;103;60 2;255;114;71"
        ;;
      *)
        accent="${esc}[38;5;209m"
        badge="${esc}[1;38;5;16;48;5;209m"
        shades="5;166 5;166 5;202 5;202 5;209 5;209"
        ;;
    esac
    bold="${esc}[1m"
    ok="${esc}[32m"
    warn="${esc}[33m"
    err="${esc}[31m"
    dim="${esc}[2m"
    reset="${esc}[0m"
  fi
  case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
    *[Uu][Tt][Ff]-8* | *[Uu][Tt][Ff]8*)
      g_ok="✓" g_fail="✗" g_sep="·"
      spin_frames="⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏"
      bar_full="█" bar_empty="░"
      rule="────────────────────────────────"
      ;;
    *)
      g_ok="+" g_fail="x" g_sep="-"
      spin_frames="- \\ | /"
      bar_full="#" bar_empty="-"
      rule="--------------------------------"
      ;;
  esac
}

# header prints the title, naming the version $1.
header() {
  printf '\n  %s atogaki %s %sinstaller %s %s%s\n' "$badge" "$reset" "$dim" "$g_sep" "$1" "$reset" >&2
  printf '  %s%s%s\n\n' "$dim" "$rule" "$reset" >&2
}

# draw redraws the open step's line with the mark $1 and the text $2. Lines do
# not wrap meanwhile, so that a narrow terminal cuts the line short instead of
# keeping a copy of it on every redraw.
draw() {
  printf '\r\033[?7l  %s%s%s %-10s %s\033[K\033[?7h' "$accent" "$1" "$reset" "$step" "$2" >&2
}

# step_begin opens the step named $1. step_end or die replaces its line.
step_begin() {
  step=$1
  if [ "$interactive" = 1 ]; then
    printf '\033[?25l' >&2
    draw "${spin_frames%% *}" ""
  fi
}

# close_step ends the open step with the color $1, the mark $2, and the text $3.
close_step() {
  [ "$interactive" = 0 ] || printf '\r\033[K' >&2
  printf '  %s%s%s %-10s %s\n' "$1" "$2" "$reset" "$step" "$3" >&2
  step=""
}

# step_end marks the open step as done, with the text $1.
step_end() { close_step "$ok" "$g_ok" "$1"; }

# note prints the warning $1, and the line $2 below it.
note() {
  printf '\n  %s!%s %s\n' "$warn" "$reset" "$1" >&2
  printf '      %s%s%s\n' "$dim" "$2" "$reset" >&2
}

# die marks the open step as failed, prints the error $1 and the end of the
# output of the command that failed, if there is any, and stops.
die() {
  [ -z "$step" ] || close_step "$err" "$g_fail" ""
  printf '    %serror:%s %s\n' "$err" "$reset" "$1" >&2
  if [ -n "$new" ] && [ -s "$new/tmp/log" ]; then tail -n 15 "$new/tmp/log" | sed 's/^/    /' >&2; fi
  exit 1
}

has() { command -v "$1" >/dev/null 2>&1; }

# busy runs a command in the background and animates the open step until it
# ends: with the progress of the download to file $1, or only the spinner when
# $1 is empty. It returns what the command does.
busy() {
  file=$1
  shift
  "$@" >"$new/tmp/log" 2>&1 &
  job=$!
  while [ "$interactive" = 1 ] && kill -0 "$job" 2>/dev/null; do
    frame=${spin_frames%% *}
    spin_frames="${spin_frames#* } $frame"
    if [ -n "$file" ]; then progress "$file"; else detail=""; fi
    draw "$frame" "$detail"
    sleep 0.1 2>/dev/null || sleep 1
  done
  status=0
  wait "$job" || status=$?
  job=""
  return "$status"
}

# progress sets detail to a bar for the download to file $1, or to nothing
# until its size is known from the headers. The bar gets lighter to the right.
progress() {
  detail=""
  total=$(content_length)
  got=$(size_of "$1")
  [ "$total" -gt 0 ] || return 0
  filled=$((got * 24 / total))
  cell=0
  for shade in $shades; do
    for _ in 1 2 3 4; do
      if [ "$cell" -lt "$filled" ]; then
        detail="$detail${esc}[38;${shade}m$bar_full"
      else
        detail="$detail$reset$dim$bar_empty"
      fi
      cell=$((cell + 1))
    done
  done
  detail="$detail$reset $(printf '%3s%%' $((got * 100 / total)))  $dim$(megabytes "$got") of $(megabytes "$total") MB$reset"
}

# content_length prints the size that the response announces, or 0 as long as it
# is not known. Redirects are skipped.
content_length() {
  if [ ! -f "$new/tmp/headers" ]; then
    echo 0
    return
  fi
  awk 'BEGIN { ok = 1 }
    /^HTTP\// { ok = ($2 ~ /^2/); n = 0 }
    ok && tolower($1) == "content-length:" { n = $2 }
    END { printf "%d\n", n }' "$new/tmp/headers"
}

# size_of prints the size of file $1 in bytes, or 0 when it is not there.
size_of() {
  if [ -f "$1" ]; then echo $(($(wc -c <"$1"))); else echo 0; fi
}

megabytes() { awk -v n="$1" 'BEGIN { printf "%.1f", n / 1048576 }'; }

# These take the place of the subshell they run in, so that the process that
# `clean` stops is the program itself.
run_curl() { exec curl -fsSL --retry 2 -D "$new/tmp/headers" -o "$2" "$1"; }
run_npm() {
  cd "$new/app"
  exec "$new/node/bin/node" "$new/node/lib/node_modules/npm/bin/npm-cli.js" ci --cache "$new/tmp/npm" \
    --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier --loglevel=error </dev/null
}

# fetch downloads the address $1 to file $2.
fetch() {
  rm -f "$new/tmp/headers"
  busy "$2" run_curl "$1" "$2" || die "could not download $1"
}

# verify stops unless file $1 has the SHA-256 sum $2.
verify() {
  if has sha256sum; then sum=$(sha256sum "$1"); else sum=$(shasum -a 256 "$1"); fi
  [ "${sum%% *}" = "$2" ] || die "the download is damaged, or is not the file it should be. Nothing was changed"
}

# unpack puts the content of archive $1 in the new folder $2.
unpack() {
  mkdir "$2"
  busy "" tar -xzf "$1" -C "$2" --strip-components 1 || die "could not unpack ${1##*/}"
}

# find_platform sets target to this computer, in the words of Node's downloads,
# and stops when there is no Node or no Chrome for it.
find_platform() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) die "this installer is for macOS and Linux. On Windows, use it inside WSL" ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) die "there is no version for $(uname -m) processors" ;;
  esac
  # A terminal that runs under Rosetta says x86_64 on an Apple processor.
  if [ "$os-$arch" = darwin-x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
    arch=arm64
  fi
  if [ "$os" = linux ] && { ldd --version 2>&1 || true; } | grep -qi musl; then
    die "Alpine Linux and others with musl are not supported, because the Chrome that draws the videos does not run on it"
  fi
  target=$os-$arch
}

install_node() {
  fetch "$NODE_RELEASES/SHASUMS256.txt" "$new/tmp/sums"
  line=$(grep -E "node-v[0-9.]+-$target\.tar\.gz\$" "$new/tmp/sums") || die "nodejs.org has no Node for $target"
  name=${line##* }
  node=${name#node-}
  fetch "$NODE_RELEASES/$name" "$new/tmp/node.tar.gz"
  verify "$new/tmp/node.tar.gz" "${line%% *}"
  unpack "$new/tmp/node.tar.gz" "$new/node"
  step_end "${node%%-*}  $dim$(megabytes "$(size_of "$new/tmp/node.tar.gz")") MB, only for Atogaki$reset"
}

install_program() {
  fetch "$downloads/atogaki.tar.gz" "$new/tmp/atogaki.tar.gz"
  fetch "$downloads/atogaki.tar.gz.sha256" "$new/tmp/sum"
  read -r sum _ <"$new/tmp/sum" || die "the checksum of Atogaki is empty"
  verify "$new/tmp/atogaki.tar.gz" "$sum"
  unpack "$new/tmp/atogaki.tar.gz" "$new/app"
  installed=$("$new/node/bin/node" -p 'require(process.argv[1]).version' "$new/app/packages/cli/package.json" 2>"$new/tmp/log") ||
    die "the download is not a version of Atogaki. Nothing was changed"
  step_end "v$installed"
}

# put_in_place swaps the new version for the one that is there, if any, and
# writes the command. It does so only once the new version has started.
put_in_place() {
  "$new/node/bin/node" "$new/app/packages/cli/bin/atogaki.js" --version >/dev/null 2>"$new/tmp/log" ||
    die "the new version does not start. Nothing was changed"
  rm -rf "$new/tmp"
  if [ -d "$root" ]; then mv "$root" "$old"; fi
  mv "$new" "$root"
  rm -rf "$old"
  mkdir -p "$bin"
  cat >"$launcher.new" <<LAUNCHER
#!/bin/sh
$MARK
exec "$root/node/bin/node" "$root/app/packages/cli/bin/atogaki.js" "\$@"
LAUNCHER
  chmod 755 "$launcher.new"
  mv -f "$launcher.new" "$launcher"
}

# clean runs at the end, however it comes about. It stops what is still running,
# gives the terminal its cursor and line wrapping back, and removes everything
# unfinished.
clean() {
  if [ -n "$job" ]; then
    kill "$job" 2>/dev/null || true
    wait "$job" 2>/dev/null || true
  fi
  if [ "$interactive" = 1 ]; then
    [ -z "$step" ] || printf '\r\033[K' >&2
    printf '\033[?7h\033[?25h' >&2
  fi
  if [ -n "$new" ]; then
    rm -rf "$new"
    # Only there when the swap was cut short.
    if [ -d "$old" ] && [ ! -d "$root" ]; then mv "$old" "$root"; fi
  fi
}

say_what_is_missing() {
  if ! has ffmpeg; then
    if has brew; then
      how="brew install ffmpeg"
    elif has apt-get; then
      how="sudo apt-get install ffmpeg"
    elif has dnf; then
      how="sudo dnf install ffmpeg"
    elif has pacman; then
      how="sudo pacman -S ffmpeg"
    else
      how="https://ffmpeg.org/download.html"
    fi
    note "Rendering also needs ffmpeg, which is not installed. Get it with:" "$how"
  fi
  case ":$PATH:" in
    *":$bin:"*) ;;
    *) note "$short_bin is not on your PATH. Add it to your shell's settings:" "export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
  esac
}

# main installs Atogaki. It is called on the last line, so that a download of
# this script that breaks off runs nothing.
main() {
  step="" job="" new=""
  setup_style
  trap clean EXIT
  trap 'exit 130' INT
  trap 'exit 143' HUP TERM

  [ -n "${HOME:-}" ] || die "HOME is not set"
  for tool in curl tar grep awk uname; do has "$tool" || die "$tool is needed to install Atogaki"; done
  has sha256sum || has shasum || die "sha256sum or shasum is needed to check the downloads"

  version=${1:-latest}
  version=${version#v}
  case "$version" in
    latest) downloads=$RELEASES/latest/download ;;
    [0-9]*.[0-9]*.[0-9]*) version=v$version downloads=$RELEASES/download/$version ;;
    *) die "\"$version\" is not a version, such as v0.2.0" ;;
  esac
  downloads=${ATOGAKI_DOWNLOADS:-$downloads}

  share=$HOME/.local/share
  bin=$HOME/.local/bin
  # Only for people to read.
  # shellcheck disable=SC2088
  short_bin="~/.local/bin"
  root=$share/atogaki
  launcher=$bin/atogaki
  # Also for a link to a folder, as `mv` would put the command inside it.
  [ ! -d "$launcher" ] || die "$short_bin/atogaki is a folder. Move it away, then run this again"
  if [ "${ATOGAKI_FORCE:-}" != 1 ] && { [ -L "$launcher" ] || { [ -e "$launcher" ] && ! grep -qF "$MARK" "$launcher"; }; }; then
    die "$short_bin/atogaki is not from this installer. Move it away, or set ATOGAKI_FORCE=1 to replace it, then run this again"
  fi

  header "$version"

  step_begin platform
  find_platform
  step_end "$target"

  mkdir -p "$share"
  old=$share/.atogaki-old-$$
  new=$share/.atogaki-new-$$
  mkdir "$new" "$new/tmp"

  step_begin node
  install_node
  step_begin atogaki
  install_program
  step_begin packages
  busy "" run_npm || die "npm could not install what Atogaki depends on. Nothing was changed"
  step_end "everything it depends on"
  step_begin install
  put_in_place
  step_end "$short_bin/atogaki"

  printf '\n  Atogaki %s%s%s%s is ready. Run %satogaki%s to make a video of a recent session.\n' \
    "$bold" "$accent" "v$installed" "$reset" "$bold" "$reset" >&2
  say_what_is_missing
  printf '\n' >&2
}

main "$@"
