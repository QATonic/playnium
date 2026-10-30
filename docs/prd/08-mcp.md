# PRD 08 — MCP proxy (epic level, pulled forward to 3rd)

**Status:** draft · **Order:** 3rd · **Package:** `@playnium/mcp-proxy`

## Problem (verified)

Playwright MCP accessibility snapshots blow token limits on large sites (Amazon: ~206K
chars). Snapshots include every DOM element — off-screen footers, occluded buttons, inert
subtrees — so agents write tests against things a user cannot reach (issue #39955; an
independent benchmark found 18 of 26 unreachable elements surfaced). ~114K tokens per
test in one benchmark. Login walls stall agents. Version drift between `@playwright/test`,
`@playwright/mcp`, and browsers. Client bugs in Cursor 2.x and Go MCP clients.

## Architecture

A stdio/HTTP MCP server that wraps `@playwright/mcp` as its upstream. Clients connect to
the proxy; the proxy forwards tool calls and transforms results. Zero changes to the
upstream server.

## Epics

| epic | outcome |
|---|---|
| E8.1 Snapshot shaping | depth limits, interactive-only mode, diff-only after first snapshot, `find`/`search` tools so the model queries instead of reading |
| E8.2 Reachability filter | drop off-screen, occluded, inert, `aria-hidden` cascade; annotate the rest with viewport position |
| E8.3 Token budget | per-session budget; large results spill to disk with a path reference |
| E8.4 Auth broker | holds a logged-in context, injects `storageState`, handles TOTP, refreshes on expiry |
| E8.5 Least-privilege profiles | tool allowlists per use case: explore / generate / heal |
| E8.6 Compatibility shims | keep-alive handling for Go clients; Cursor invocation workaround |
| E8.7 Readiness scorecard | tells a team whether their suite is stable enough for agents yet (reads Module 4 history) |

## Non-goals

A new MCP server. Vision/screenshot-based perception.

## Gate to start

Module 4 shipped (the scorecard needs history). Reachability benchmark (E8.2) ships with
its own eval: ≥ 95% of unreachable elements filtered on the `perceive` ground-truth set.
