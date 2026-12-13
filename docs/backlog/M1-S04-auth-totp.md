---
id: M1-S04
title: authProvider — TOTP helper for 2FA logins
module: 1
epic: auth
status: in-progress
size: S
agent: fixture-author
blocked-by: [M1-S01]
prd: docs/prd/01-readiness.md
---

## Why

2FA-protected apps force teams to script the UI code entry; practitioners use `otpauth`.
We should not add a runtime dependency, so implement RFC 6238 with Node's `crypto`.

## Scope

`totp(secret: string, { digits = 6, period = 30, algorithm = 'sha1' })` exported from
`@playnium/fixtures`; usable inside the `login` function.

## Acceptance criteria

- [ ] Unit tests against RFC 6238 Appendix B vectors (SHA-1, 8 digits) — all pass
- [ ] Base32 secrets with and without padding accepted; whitespace stripped
- [ ] Demo server `/api/login` accepts an optional `code` validated with the same algorithm; a `playnium.spec.ts` case logs in with TOTP
- [ ] Secret is never logged; the function never reads env vars itself (caller passes the secret)
- [ ] `pnpm gate` green

## Out of scope

HOTP, WebAuthn/passkeys (Module 5 adapter work).
