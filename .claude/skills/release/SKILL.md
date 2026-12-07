---
name: release
description: Cut a release of the Playnium packages — bump versions, update CHANGELOG, build, and run a publish dry-run. Use when a milestone is complete and evals are green.
---

# /release <patch|minor|major>

1. `pnpm typecheck && pnpm build && pnpm eval` must be green. Stop otherwise.
2. Bump `version` in `packages/fixtures/package.json` and `packages/reporter/package.json`
   (keep them in lockstep).
3. Move `CHANGELOG.md` `Unreleased` items under the new version with today's date.
   Skip the bump when the current version has never been published
   (`npm view @playnium/fixtures@<version>` is a 404): the first release is 0.1.0 as it stands.
4. In each package folder, `npm publish --dry-run --access public` (the command
   `release.yml` runs) and paste the output in the summary. Check the tarball lists `dist/`,
   `README.md`, `LICENSE` and `package.json`, and nothing else.
5. Create a commit `chore(release): vX.Y.Z` and a tag `vX.Y.Z`. Do not push; a human pushes.
6. Publishing is `.github/workflows/release.yml`, triggered by the tag. It refuses a tag that
   is not on `main` or does not match both versions, runs `pnpm gate`, and publishes with
   provenance. So the release commit reaches `main` (PR) before the human pushes the tag.
   Never `npm publish` from a laptop (`docs/security.md` T-6).
