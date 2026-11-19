# Security

**Last reviewed:** 2026-10-30 · **Enforced by:** `cold-reviewer` (BLOCK), `scripts/check-internals.mjs`

Playnium runs inside customers' test processes and inside the browser pages they test.
That is a position of trust. This document is the threat model and the rules that follow
from it. Items marked **D-n** are decisions; **T-n** are threats; open items link to stories.

## What we touch

| surface | package | what |
|---|---|---|
| Browser main world | fixtures | `addInitScript` wraps `fetch`, `XMLHttpRequest`, `history.pushState/replaceState`, installs a `MutationObserver`, exposes `window.__playnium` |
| Test process | fixtures | `test.extend`, `page.evaluate`, `page.waitForFunction`, attachments |
| Test process | reporter | reads `TestCase`/`TestResult`, runs `git rev-parse`, reads env vars, writes files |
| Disk | reporter | `.playnium/history.jsonl`, `playnium-report/`, (planned) `.playnium/quarantine.json` |
| Disk | fixtures | `.playnium/auth/*.json` (M1-S01; written, not yet read) |
| Network | none | no package makes outbound requests. Ever. Telemetry, if added, is opt-in and a separate story with its own review. |

## Threats and responses

**T-1 Page code reads or tampers with instrumentation.** The app under test (or a third-party
script in it) can read `window.__playnium` and call `setIgnore([])`, or replace `fetch`
after we wrapped it.
→ Impact: wrong `appIdle` results, not code execution. Response (X-S02): the exposed
object is frozen, state lives in a closure, `window.fetch` is an accessor so a later
replacement is wrapped too, and helpers ignore any `window.__playnium` whose `__v` is not 1.
We accept that a hostile page can degrade our signal; it cannot escalate.

**T-2 Locator-string evaluation.** `strictMode.ts` evaluates Playwright's printed `aka`
chains via `new Function()` behind a regex allowlist. Accessible names in those chains come
from page content.
→ Impact: a crafted accessible name that passes the allowlist could execute in the test
process. The allowlist is tight (method-call grammar only, no `;`, no backticks), and we
found no bypass, but a parser is the correct design. **D-1: X-S01 replaces evaluation with
a parser before any partner install.** Until then, `explainStrictMode: false` is the
documented mitigation.

**T-3 Request data leakage.** Our fetch/XHR wrapper sees every URL the app requests.
→ Response: we store URLs only, never headers or bodies, and cut them at the first `?` or
`#` before storage (X-S02; `packages/fixtures/test/initScript.test.ts` greps the
source for any reference to headers or bodies). Nothing leaves the page except through `page.evaluate` into the test process.

**T-4 Secrets in reports.** Error messages can contain tokens, emails, URLs with keys.
`history.jsonl` and `summary.json` persist them; partners send us `summary.json`.
→ Response: M4-S06 builtin redaction of error text (emails, bearer/basic tokens, JWTs, AWS key
ids, key-like query params, URL credentials), custom patterns, documented as best-effort.
Test titles, file paths and branch names are not redacted. **D-2: no partner data is accepted before
M4-S06 ships.**

**T-5 Auth cache on disk.** `authProvider` (M1-S01) writes `storageState` with session
cookies.
→ Response: files are mode `0600` (not enforced on Windows), written via a temp file and
rename, keyed by role + baseURL hash, and the README says to gitignore `.playnium/` and keep
it out of CI caches and artifacts. We never write credentials (passwords, TOTP secrets) —
only the resulting cookies; the user's `login` function closes over its own credentials, so
they never pass through Playnium. Login errors keep only their first line, because
Playwright appends the response body. As of M1-S01 the file is written but not read back.

**T-6 Supply chain.** We are a dev dependency in CI, where secrets live.
→ **D-3:** zero runtime dependencies in `@playnium/fixtures`; Node built-ins only in
`@playnium/reporter`. Peer-depend on `@playwright/test`. Dev deps are pinned via lockfile;
`pnpm audit` in CI; npm publish with provenance (`--provenance`) from CI only, never from a
laptop; 2FA on the npm org; a `SECURITY.md` with a disclosure address.

**T-7 Reporter runs shell commands.** `gitInfo()` executes `git rev-parse`.
→ Response: fixed argv, no user input, `stdio` ignored on error, wrapped in try/catch. Env
vars (`GITHUB_SHA`, etc.) take precedence so CI never shells out.

**T-8 Agent-generated code (Modules 8–9, future).** Agents will propose test changes.
→ **D-4:** no Playnium component ever commits or pushes. Output is a PR or a diff for a
human. The heal-diff classifier (E9.1) is a gate, not an author.

**T-9 Test-traffic handshake (Module 5, future).** Allowlisting test traffic through a WAF
is one misconfiguration away from an open door.
→ **D-5:** rotating signed headers with short TTL; config generator refuses to emit a
static token; `pw doctor` checks TTL and scope. Never a bypass of protection on sites the
team does not control — that is a non-goal, not a feature request.

## Rules for agents (enforced in review)

1. No `eval`, `new Function`, `vm.runInContext` anywhere in `packages/*/src` after X-S01.
2. No outbound network calls from any package.
3. Nothing in the init script reads request headers, bodies, cookies, or storage.
4. Files written by Playnium: only under `.playnium/`, `playnium-report/`, or `testInfo.outputPath()`.
5. Shell commands: fixed argv only, never interpolated.
6. New dependency = FLAG with written justification; runtime dependency in fixtures = BLOCK.
7. Secrets are never logged, attached, or written. If a value could be a secret, it is redacted or omitted.

## Disclosure

`SECURITY.md` at the repo root: report to the address there; we acknowledge within 2
business days and fix critical issues before any other work.
