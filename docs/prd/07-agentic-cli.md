# PRD 07 — Agentic CLI companion (epic level)

**Status:** draft · **Order:** 6th · **Package:** `@playnium/agent-cli`

## Problem (verified)

`@playwright/cli` element refs (`e15`) go stale after navigation or re-render, forcing
re-snapshot loops. Session state persists across invocations and pollutes later runs.
Headless Chromium only by default. Requires shell access. Slower wall-clock than MCP
because agents need more calls. Upstream bugs: deprecated `playwright-cli` npm name,
macOS socket-path overflow, broken `attach --endpoint`.

## Epics

| epic | outcome |
|---|---|
| E7.1 Stable refs | fingerprint-based refs (role + name + structural hash) that survive re-renders; silent re-resolve on staleness |
| E7.2 Session hygiene | `--fresh` default for generation, session manifest, auto-expiry |
| E7.3 Batched steps | `run steps.yaml` executes a sequence in one call |
| E7.4 Browser matrix | replay a command sequence across engines |
| E7.5 Hosted endpoint | CLI semantics over HTTP for shell-less runtimes |
| E7.6 Upstream PRs | fix the three known bugs in `microsoft/playwright-cli` and `microsoft/playwright` |

## Non-goals

A competing CLI. Everything wraps or extends `@playwright/cli`.

## Gate to start

Module 8 proxy shipped (shares the snapshot/ref model).
