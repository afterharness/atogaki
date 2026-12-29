#!/bin/sh
# Makes the files of a release in dist/release: the archive that install.sh
# downloads, its checksum, and install.sh itself. Publishes nothing.
#
# It works on a fresh clone of the last commit, so that nothing untracked or
# left over from an earlier build can get in. The version is the one in
# packages/cli/package.json, and its tag and title are that with a "v" in front.
# SKIP_TESTS=1 leaves out the tests.

set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"
if [ -n "$(git status --porcelain)" ]; then
  echo "commit or stash your changes first: a release is made from the last commit" >&2
  exit 1
fi

out=$repo/dist/release
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

git clone --quiet --no-hardlinks "$repo" "$work/atogaki"
cd "$work/atogaki"
npm ci --no-audit --no-fund --loglevel=error
npm run --silent build
node scripts/fetch-packs.mjs --strict
[ -n "${SKIP_TESTS:-}" ] || npm test
version=$(node packages/cli/bin/atogaki.js --version)
if ! printf '%s\n' "$version" | grep -qE '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'; then
  echo "\"$version\" in packages/cli/package.json is not a semantic version, such as 0.2.0" >&2
  exit 1
fi

rm -rf "$out"
mkdir -p "$out"
cd "$work"
# Without the attributes and hidden files of macOS, which tar on Linux warns about.
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$out/atogaki.tar.gz" \
  --exclude node_modules --exclude test --exclude '*.tsbuildinfo' --exclude 'tsconfig*.json' \
  atogaki/package.json atogaki/package-lock.json atogaki/README.md atogaki/LICENSE atogaki/skills atogaki/packages
cp atogaki/install.sh "$out/install.sh"
cd "$out"
shasum -a 256 atogaki.tar.gz >atogaki.tar.gz.sha256

echo
echo "Atogaki $version is ready in dist/release:"
du -h ./*
echo
echo "To publish it, once the commit is pushed:"
echo "  gh release create v$version dist/release/* --repo afterharness/atogaki --target $(git -C "$repo" rev-parse HEAD) --title v$version --generate-notes"
