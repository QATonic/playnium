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
- [ ] No `uses:` line without a 40-char SHA
- [ ] `npm view @playnium/fixtures` shows the version with a provenance attestation
- [ ] `SECURITY.md` disclosure address is monitored (human confirms)
- [ ] `pnpm gate` green
