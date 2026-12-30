# Working on Atogaki

What Atogaki is, how it is built, and how to test it are in [README.md](README.md).

## Versions

A pull request with changes that call for a semver update of any kind, major, minor, or patch, must include that update as part of its change set. It is never left for a later commit or pull request, so that a release can be made from `main` as soon as the pull request is merged.

- Compare the version in `packages/cli/package.json` on `main` with the latest release on GitHub. If it is already released, raise it. If it is not, raise it only when your change calls for a larger step than the one it already takes.
- All packages share one version. Change it in every `packages/*/package.json`, and for each of them in `package-lock.json`, and change nothing else in those files. `npm version` also reformats them, so do not use it.
- Commit it as `chore: release vX.Y.Z`.
- Changes that people who use Atogaki cannot notice, such as to tests or to this file, need no update.
