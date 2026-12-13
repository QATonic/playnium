---
id: M1-S08
title: appIdle — EventSource/WebSocket awareness and diagnostics
module: 1
epic: readiness
status: in-progress
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

`appIdle` ignores streams by design, but when it times out users cannot tell whether a
stream, a stuck fetch, or constant DOM mutation held it open.

## Scope

Instrument `EventSource` and `WebSocket` constructors (count only, never wait). On
`appIdle` timeout, throw an error whose message lists: pending fetch/XHR URLs, open stream
URLs, mutations in the last `quietMs`, and the ignore patterns in effect.

## Acceptance criteria

- [x] `playnium.spec.ts`: `appIdle({ timeout: 500, quietMs: 10_000 })` on `/busy-network` throws; message contains `/events` under "open streams" and `/api/heartbeat` under "ignored"
  (the heartbeat pattern comes from the suite's `use.playnium.appIdle.ignore`; the error is still
  Playwright's `TimeoutError`; naive: a `networkidle` timeout names no stream)
- [x] `pendingRequests(page)` gains a sibling `idleDiagnostics(page)` returning the same structure
  (eval on `/busy-network`, `null` on a page that owns `window.__playnium`; page-side unit tests
  in `test/initDiagnostics.test.ts`)
- [x] No behavior change when streams are absent (existing eval still green)
- [x] README: diagnostics example
- [ ] `pnpm gate` green

## Notes

- Public API (in the AC): `idleDiagnostics(page, { quietMs? })` and its result type
  `IdleDiagnostics`; the optional `quietMs` sets the window for `mutations` (appIdle passes its
  own). `renderIdleDiagnostics` is internal. Flagged in the PR.
- The timeout error is Playwright's own `TimeoutError` with the diagnostics appended to its
  message (and stack head), so `instanceof errors.TimeoutError` still holds.
- The init script contract stays `__v: 1`: a v1 object without `diagnostics()` (an older
  script) gives `null`, and appIdle then throws the plain timeout.
- Streams are counted from their constructors (Proxies, like fetch) and listed while their
  `readyState` is open or connecting; at most 100, held by `WeakRef`.
