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
  message and to the head of its stack (which Playwright 1.63 starts with the bare message,
  not `TimeoutError:`), so `instanceof errors.TimeoutError` still holds. The diagnostics are
  read through `waitForFunction` bounded to 1 s, so a stuck page still gets appIdle's
  timeout, and a render failure (a foreign `__playnium` with odd data) keeps the plain error.
- Cold review (fixed): stack head not rewritten on Playwright-shaped stacks, unbounded
  diagnostics read, render errors replacing the timeout, naive case not checking it timed
  out, `ws.constructor !== WebSocket`, open streams evicted before closed ones.
- No-op proof: with diagnostics stubbed to report nothing, both playnium M1-S08 cases fail
  (`Received string: "page.waitForFunction: Timeout 500ms exceeded."` and
  `expect(received).not.toBeNull()`).
- Bench (P-1, by hand): see `docs/performance.md`; no measurable change.
- `docs/security.md` rule 3 gained a sentence on stream URLs: needs human approval.
- The init script contract stays `__v: 1`: a v1 object without `diagnostics()` (an older
  script) gives `null`, and appIdle then throws the plain timeout.
- Streams are counted from their constructors (Proxies, like fetch) and listed while their
  `readyState` is open or connecting; at most 100, held by `WeakRef`.
