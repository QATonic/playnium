---
name: release
description: Cut a release of the Playnium packages — bump versions, update CHANGELOG, build, and run a publish dry-run. Use when a milestone is complete and evals are green.
---

# /release <patch|minor|major>

1. `pnpm typecheck && pnpm build && pnpm eval` must be green. Stop otherwise.
2. Bump `version` in `packages/fixtures/package.json`, `packages/reporter/package.json` and
   `packages/eslint-config/package.json` (keep them in lockstep: `release.yml` refuses a tag
   that does not match all three).
3. Move `CHANGELOG.md` `Unreleased` items under the new version with today's date.
   Skip the bump when the current version has never been published
   (`npm view @playnium/fixtures@<version>` is a 404): the first release is 0.1.0 as it stands.
4. In each package folder, `npm publish --dry-run --access public` (the command
   `release.yml` runs) and paste the output in the summary. Check the tarball lists `dist/`,
   `README.md`, `LICENSE` and `package.json`, and nothing else.
5. Create a commit `chore(release): vX.Y.Z` on a branch and open a PR. Do not tag yet: a
   squash or rebase merge puts a different commit on `main`, and `release.yml` refuses a tag
   that is not on `main`.
6. After the merge, a human tags the commit `main` now has for it and pushes the tag:
   `git fetch && git tag vX.Y.Z origin/main && git push origin vX.Y.Z`.
   `.github/workflows/release.yml` then checks the tag is on `main` and matches all three versions,
   runs the audit and `pnpm gate`, packs, and a separate job publishes with provenance.
   The audit needs the registry: a new high advisory blocks a release until it is handled.
   Never `npm publish` from a laptop (`docs/security.md` T-6).
