---
id: X-S02
title: Security — harden the init script against page interference and leakage
module: 1
epic: security
status: done
size: M
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

`PLAYNIUM_INIT_SCRIPT` runs in the page's main world. Page code can read or tamper with
`window.__playnium`, and our fetch/XHR wrappers see every URL the app requests
(security.md, T-1, T-3).

## Scope

1. Store state in a closure; expose `window.__playnium` as a frozen object of functions only (no raw state).
2. Never record request bodies or headers — URLs only, and strip query strings before storing (`appIdle` matching runs on the stripped URL; document it).
3. Guard against double-wrapping if the script is injected twice or the app replaces `fetch` later: wrap lazily via a getter that re-checks identity.
4. If `window.__playnium` already exists and is not ours (property `__v !== 1`), log once and do not install.

## Acceptance criteria

- [x] `Object.isFrozen(window.__playnium)` is true; `pending()` returns URLs without query strings
- [x] Demo page that overwrites `window.fetch` after load: `appIdle` still tracks requests (eval case)
- [x] Demo page that defines `window.__playnium = {}` before our script: fixture logs one warning and `appIdle` resolves immediately (does not hang)
- [x] Request headers and bodies are never referenced in `initScript.ts` (grep test)
- [x] `pnpm gate` green (CI run 45006088597 on main, 2026-11-22; marked in review 2026-11-30)
