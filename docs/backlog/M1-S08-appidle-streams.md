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

- [ ] `playnium.spec.ts`: `appIdle({ timeout: 500, quietMs: 10_000 })` on `/busy-network` throws; message contains `/events` under "open streams" and `/api/heartbeat` under "ignored"
- [ ] `pendingRequests(page)` gains a sibling `idleDiagnostics(page)` returning the same structure
- [ ] No behavior change when streams are absent (existing eval still green)
- [ ] README: diagnostics example
- [ ] `pnpm gate` green
