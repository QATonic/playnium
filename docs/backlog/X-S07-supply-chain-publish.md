---
id: X-S07
title: Supply chain and first publish — audit, pinned actions, provenance, 0.1.x on npm
module: X
epic: security
status: in-progress
size: S
agent: human
blocked-by: [X-S04, M1-S11]
prd: docs/prd/00-product.md
---

## Why

`docs/security.md` T-6 promises `pnpm audit` in CI and provenance publishing from CI only;
neither exists. Actions are pinned by tag, not commit SHA. Milestone M-A ("packages on npm as
0.1.x") is unmet: both package names return 404 on npm. Publishing waits for the P0s
(X-S04, M1-S11) so the first public version does not ship the double-submit behavior.

## Scope

- `ci.yml`: `pnpm audit --audit-level high` (fail on high/critical); every `uses:` pinned to
  a full commit SHA with the tag in a comment; Dependabot (or Renovate) for action updates.
- `release.yml`: on `v*` tags, build and `pnpm publish --provenance --access public` with
  `id-token: write`; no npm token on laptops.
- npm org with 2FA required (human).
- Publish `@playnium/fixtures` and `@playnium/reporter` 0.1.x via `/release`.

## Acceptance criteria

- [ ] `ci.yml` runs the audit; a known-vulnerable dev dep in a throwaway branch fails it (screenshot in PR)
- [x] No `uses:` line without a 40-char SHA — `grep -rnE '^ *-? *uses:' .github/workflows | grep -v -E '@[0-9a-f]{40} # v'` prints nothing (7 `uses:` lines across both workflows, all pinned)
- [ ] `npm view @playnium/fixtures` shows the version with a provenance attestation
- [ ] `SECURITY.md` disclosure address is monitored (human confirms)
- [x] `pnpm gate` green — on `story/X-S07`: typecheck, build, unit tests, check-internals, backlog OK, `[eval] PASS — 46 expected outcomes, 0 unexpected, 0 flaky; 6 naive failures matched`. `npm publish --dry-run` per package: 7 files each (`LICENSE`, `README.md`, `dist/*` ×4, `package.json`)

## Notes

**As built (agent part, branch `story/X-S07`).**
- `ci.yml`: `permissions: contents: read`; `pnpm audit --audit-level high` after install; all
  actions pinned (checkout v4.4.0, pnpm/action-setup v4.4.0, setup-node v4.4.0,
  upload-artifact v4.6.2). `.github/dependabot.yml` updates them weekly as one grouped PR.
- Local proof of the audit: `lodash@4.17.20` as a root dev dep makes `pnpm audit --audit-level
  high` exit 1 (2 high: command injection, `_.template` code injection); reverted, it exits 0
  (1 low today). The CI screenshot from a throwaway PR is still needed for the first box.
- `release.yml`: `v*` tags. Job `build` (read-only, no secrets, no cache): stops if the repo is
  private (the registry rejects `--provenance` from one), refuses a tag not on `main` or not
  equal to both package versions, Node 24, audit + full gate on the tagged commit, `npm pack`,
  uploads the tarballs. Job `publish` (environment `npm-publish`, `id-token: write`, the token)
  installs nothing: npm >= 11.5.1 check, then `npm publish <tarball> --provenance` per
  package, skipping a version already on npm; a prerelease goes to dist-tag `next`. The split
  answers the cold review: no dependency code runs where publish credentials are reachable.
- `dependabot.yml`: minor/patch action updates grouped; majors as separate PRs.
- Both `package.json`: `repository` (with `directory`), which npm requires to match for
  provenance; the root `LICENSE` copied into each package and listed in `files`. That file
  is the Apache-2.0 boilerplate notice with a link, not the full license text; replacing it
  with the full text (Apache-2.0 §4(a) asks for a copy) is a human call. (Done 2026-12-27, below.)
- Deviation: the first publish cannot use trusted publishing, because npm configures it per
  package and the packages do not exist yet. It uses a short-lived granular token in the
  `npm-publish` environment, from CI only, so "no npm token on laptops" still holds.

**Human steps, in order.**
1. npm: 2FA on your account; create org `playnium`; require 2FA for members.
2. Make `QATonic/playnium` public before the first tag. Required: the registry rejects
   `--provenance` from a private repository, and `release.yml` stops early if it is private.
3. Decide: publish 0.1.0 with the CHANGELOG "Known issues" listed, or wait for them.
4. `SECURITY.md`: a disclosure address you monitor (box 4). Optionally replace `LICENSE` (root
   and both packages) with the full Apache-2.0 text.
5. GitHub, before any tag: a tag ruleset on `v*` (restrict creation, update, deletion to you);
   Settings → Environments → `npm-publish` with deployment tags `v*` and yourself as required
   reviewer; secret `NPM_TOKEN` = granular npm token, read/write on `@playnium`, expiry ≤ 7 days.
6. Merge this PR. `/release` opens the `chore(release): v0.1.0` PR; after it merges, tag the
   commit on `main`: `git fetch`, `git tag v0.1.0 origin/main`, `git push origin v0.1.0`.
7. After the publish: per package, Settings → Trusted publishing → GitHub Actions (QATonic /
   playnium / release.yml / npm-publish), then Publishing access → "Require two-factor
   authentication and disallow tokens". Delete the npm token and the secret; a follow-up
   commit drops `NODE_AUTH_TOKEN` from `release.yml`.
8. `npm view @playnium/fixtures` and the provenance badge on npmjs.com tick box 3.

**Release prep (2026-12-27, branch `chore/release-v0.1.0`).**
- `LICENSE` (root and all three packages) is now the full Apache-2.0 text.
- `SECURITY.md` points to GitHub private vulnerability reporting instead of the placeholder
  address. The repo is public since 2026-12-27, but the feature is still off. Human: turn it
  on under Settings → Advanced Security before merging this, and watch the repo for security alerts; that is what box 4 now asks you to confirm.
- `v0.1.0` already exists on the remote, at 591af13 (2026-12-08). Its release run stopped at the
  private-repo check, so nothing was published from it. In step 6, delete it first:
  `git push origin :refs/tags/v0.1.0`, then `git tag -f v0.1.0 origin/main` and push it.
- The `npm-publish` environment does not exist yet, and `NPM_TOKEN` is a repository secret,
  which any workflow can read. **Do step 5 before pushing the tag:** the repo is public, so the
  private-repo check no longer stops a release, and GitHub creates a missing environment with
  no reviewer. The secret is from 2026-12-08; with a 7-day expiry it needs a new token.
