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

- [x] Unit tests against RFC 6238 Appendix B vectors (SHA-1, 8 digits) — all pass (SHA-256 and SHA-512
  vectors too; `packages/fixtures/test/totp.test.ts`)
- [x] Base32 secrets with and without padding accepted; whitespace stripped (and dashes, any case)
- [x] Demo server `/api/login` accepts an optional `code` validated with the same algorithm; a `playnium.spec.ts` case logs in with TOTP
  (required for users named `2fa-…`; the server has its own HMAC code and the raw key, so the
  eval does not check `totp` against itself; naive: password-only login gets 401)
- [x] Secret is never logged; the function never reads env vars itself (caller passes the secret) (unit tests:
  errors never quote the secret; the source has no `process.env` or `console.`)
- [ ] `pnpm gate` green

## Out of scope

HOTP, WebAuthn/passkeys (Module 5 adapter work).

## Notes

- Public API: `totp` with the Scope's signature, plus its options type `TotpOptions` (as
  `AppIdleOptions` is exported for `appIdle`); flagged in the PR. The testable core
  `totpAt(secret, unixSeconds, options)` stays internal.
- `digits` is limited to 6–8 as in RFC 6238 (a 31-bit value makes 9–10 digits weaker
  than they look), `period` to a positive integer; a bad option throws an error naming the
  option, never the secret. A secret that is not a string (an unset environment variable),
  not base32, or of an impossible base32 length is a clear `[playnium] totp:` error.
- Cold review (fixed): impossible base32 lengths and non-ASCII letters were accepted, an
  undefined secret gave a TypeError, digits capped at 8, README now states RFC 6238's
  single-use rule (one 2FA account per worker). With `totp()` stubbed to a constant, the
  playnium case fails in setup (`login … failed: … 401 Unauthorized`).
