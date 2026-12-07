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
- `release.yml`: `v*` tags; refuses a tag not on `main` or not equal to both package
  versions; Node 24 and an npm >= 11.5.1 check (trusted publishing); audit + full gate on the
  tagged commit; `npm publish --provenance --access public` per package, skipping a version
  already on npm so a re-run completes a partial release. Environment `npm-publish`, no cache.
- Both `package.json`: `repository` (with `directory`), which npm requires to match for
  provenance; the root `LICENSE` copied into each package and listed in `files`. That file
  is the Apache-2.0 boilerplate notice with a link, not the full license text; replacing it
  with the full text (Apache-2.0 §4(a) asks for a copy) is a human call.
- Deviation: the first publish cannot use trusted publishing, because npm configures it per
  package and the packages do not exist yet. It uses a short-lived granular token in the
  `npm-publish` environment, from CI only, so "no npm token on laptops" still holds.

**Human steps, in order.**
1. npm: 2FA on your account; create org `playnium`; require 2FA for members.
2. Decide: make `QATonic/playnium` public (npm attaches provenance only for public repos,
   so box 3 cannot pass on a private one).
3. Decide: publish 0.1.0 with the CHANGELOG "Known issues" listed, or wait for them.
4. `SECURITY.md`: a disclosure address you monitor (box 4).
5. GitHub: Settings → Environments → `npm-publish` (deployment tags `v*`, yourself as required
   reviewer); secret `NPM_TOKEN` = granular npm token, read/write on `@playnium`, expiry ≤ 7 days.
6. Merge this PR; `/release` prepares `chore(release): v0.1.0`; once on `main`, push tag `v0.1.0`.
7. After the publish: per package, Settings → Trusted publishing → GitHub Actions (QATonic /
   playnium / release.yml / npm-publish), then Publishing access → "Require two-factor
   authentication and disallow tokens". Delete the npm token and the secret; a follow-up
   commit drops `NODE_AUTH_TOKEN` from `release.yml`.
8. `npm view @playnium/fixtures` and the provenance badge on npmjs.com tick box 3.
