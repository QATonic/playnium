# PRD 05 — Environment realities (epic level)

**Status:** draft · **Order:** 9th · **Packages:** `@playnium/env`, `playnium-py`, `playnium-java`

## Problem (verified)

Stock Playwright is flagged by Cloudflare, Akamai, and DataDome on protected staging
environments. Playwright runs patched open-source engines, so WebKit ≠ Safari and there
is no real iOS. Non-TypeScript bindings miss UI mode, component testing, and the newest
runner features.

## Epics

| epic | outcome |
|---|---|
| E5.1 Test-traffic handshake | config generator for Cloudflare/Akamai/reCAPTCHA that allowlists the team's **own** test traffic via rotating signed headers; `pw doctor` verifies it. Never a bypass of third-party protection. |
| E5.2 Provider adapter | tagged projects route to real-Safari / real-device grids; native steps bridge to Appium in one config |
| E5.3 Companion bindings | `appIdle` and `gotoReady` for Python and Java via `add_init_script` + the same page-side state |

## Non-goals

Hosting devices. Any evasion of bot detection on sites the team does not control.

## Gate to start

One partner blocked by a WAF on their own staging; one partner on Python.
