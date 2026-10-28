---
name: release
description: Cut a release of the Playnium packages — bump versions, update CHANGELOG, build, and run a publish dry-run. Use when a milestone is complete and evals are green.
---

# /release <patch|minor|major>

1. `pnpm typecheck && pnpm build && pnpm eval` must be green. Stop otherwise.
2. Bump `version` in `packages/fixtures/package.json` and `packages/reporter/package.json`
   (keep them in lockstep).
3. Move `CHANGELOG.md` `Unreleased` items under the new version with today's date.
4. `pnpm -r publish --dry-run --access public` and paste the output in the summary.
5. Create a commit `chore(release): vX.Y.Z` and a tag `vX.Y.Z`. Do not push; a human pushes.
