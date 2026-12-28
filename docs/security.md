# Security

**Last reviewed:** 2026-11-30 (CTO review) · **Enforced by:** `cold-reviewer` (BLOCK), `scripts/check-internals.mjs`

Playnium runs inside customers' test processes and inside the browser pages they test.
That is a position of trust. This document is the threat model and the rules that follow
from it. Items marked **D-n** are decisions; **T-n** are threats; open items link to stories.

## What we touch

| surface | package | what |
|---|---|---|
| Browser main world | fixtures | `addInitScript` wraps `fetch`, `XMLHttpRequest`, `history.pushState/replaceState`, installs a `MutationObserver`, exposes `window.__playnium` |
| Test process | fixtures | `test.extend`, `page.evaluate`, `page.waitForFunction`, attachments |
| Test process | reporter | reads `TestCase`/`TestResult`, runs `git rev-parse`, reads env vars, writes files |
| Disk | reporter | `.playnium/history.jsonl`, `playnium-report/`; reads `.playnium/quarantine.json` (M4-S02). Rewrites `history.jsonl` only to drop its oldest runs past `history.maxRuns`/`maxBytes` (M4-S07), through `history.jsonl.<pid>.tmp` in the same folder, created exclusively, then a rename |
| Disk | reporter CLI (`playnium`) | reads `.playnium/history.jsonl`, reads and writes `.playnium/quarantine.json` (through a temp file next to it, then a rename) and refuses any write outside a `.playnium` folder (`--file`); no shell, no network. Run by a human, whose diff is reviewed. The add command it and the report print is shown only for an id safe to paste in double quotes |
| Disk | fixtures | no secrets: `playnium-strict-mode.md` under `testInfo.outputPath()` (strict-mode explainer); the auth session stays in memory (M1-S16, T-5) |
| Browser main world | fixtures (M1-S11) | wraps `EventTarget.prototype.add/removeEventListener` (Proxies) to record which nodes have click-type listeners: per node, a `WeakSet` per (type, capture). Listeners are held weakly, never called, read or exposed; `window.__playnium.handled(el)` returns a boolean only |
| Network | none | no package makes outbound requests. Ever. Telemetry, if added, is opt-in and a separate story with its own review. |

## Threats and responses

**T-1 Page code reads or tampers with instrumentation.** The app under test (or a third-party
script in it) can read `window.__playnium` and call `setIgnore([])`, or replace `fetch`
after we wrapped it.
→ Impact: wrong `appIdle` results, not code execution. Response (X-S02): the exposed
object is frozen, state lives in a closure, `window.fetch` is an accessor so a later
replacement is wrapped too, and helpers ignore any `window.__playnium` whose `__v` is not 1.
We accept that a hostile page can degrade our signal; it cannot escalate.

**T-2 Locator-string evaluation — resolved (X-S01, done).** `strictMode.ts` used to evaluate
Playwright's printed `aka` chains via `new Function()` behind a regex allowlist.
→ The 2026-11-30 review confirmed the allowlist **was** bypassable: argument text such as
`locator('a'+process.getBuiltinModule('child_process').execSync(…)+'')` matched it. The
`STRICT_RE`/`AKA_RE` scan also ran over the whole error message, so page text echoed in a
matcher's "Received" output could reach it. **D-1** held: `akaParser.ts` now parses chains
into literal-only steps and applies them through Locator methods; nothing is evaluated.
That version was never published. `check-internals` now fails the build on `eval(` or
`new Function(` in `packages/*/src`, because X-S01 is `done`.

**T-3 Request data leakage.** Our fetch/XHR wrapper sees every URL the app requests.
→ Response: we store URLs only, never headers or bodies, and cut them at the first `?` or
`#` before storage (X-S02; `packages/fixtures/test/initScript.test.ts` greps the
source for any reference to headers or bodies). Nothing leaves the page except through `page.evaluate` into the test process.

**T-4 Secrets in reports.** Error messages can contain tokens, emails, URLs with keys.
`history.jsonl` and `summary.json` persist them; partners send us `summary.json`.
Since M4-S16 it also holds each failure cluster's locator, redacted first; `clusterId` is a hash of
the redacted signature, so it cannot be used to guess a redacted value.
→ Response: M4-S06 builtin redaction of error text (emails, bearer/basic tokens, JWTs, AWS key
ids, key-like query params, URL credentials), custom patterns, documented as best-effort.
Test titles, file paths and branch names are not redacted. **D-2: no partner data is accepted before
M4-S06 ships.**

**T-5a Auth session on expiry (M1-S02).** Re-login reads the `cookie` header of the
page's own navigation requests in Node (`request.allHeaders()`, never in the page) to check
that the request carried the session; values are compared, never logged. Annotations hold method and
path only. The renewed session stays in memory, like the first one: nothing is written.
Roles (M1-S03): at the end of a test Playnium reads the context's cookies in Node
(`context.cookies()`) and compares them with the role's session to see whether the test
signed out; values are compared, never logged or attached. Each role's session is held in
memory per worker, like the single one.

**T-5 Auth session at rest.** `authProvider` (M1-S01) holds a `storageState` with live
session cookies.
→ Response, **today (M1-S16): nothing is on disk.** The session lives in the worker
process's memory and dies with it. The eval gate (`check-eval.mjs`) fails if anything
is under `.playnium/auth/` after a full run, teardowns and every worker included.
We never handle credentials (passwords, TOTP secrets): the user's
`login` function closes over its own, so they never pass through Playnium. Login errors
keep only their first line, because Playwright appends the response body. Traces of
signed-in tests still contain the cookies; that is Playwright's, and the README says so.
**When this changes:** the story that adds a reader (cross-worker or cross-run reuse,
M1-S02/S03) re-opens this item. `writeSessionFile` is kept for it: owner-only (`0600`,
not enforced on Windows), written via a temp file and rename, keyed by role + baseURL hash.

Traces are a second copy. `trace: 'retain-on-failure'` stores cookies, storage and network
bodies in `test-results/**/trace.zip`, and our CI uploads `test-results` as an artifact. That
is fine for the demo; partner READMEs must say that traces of signed-in tests contain the
session.

**T-6 Supply chain.** We are a dev dependency in CI, where secrets live.
→ **D-3:** zero runtime dependencies in `@playnium/fixtures`; Node built-ins only in
`@playnium/reporter`. Peer-depend on `@playwright/test`. Dev deps are pinned via lockfile;
`pnpm audit` in CI; npm publish with provenance (`--provenance`) from CI only, never from a
laptop; 2FA on the npm org; GitHub Actions pinned by commit SHA; a `SECURITY.md` with a
disclosure address.
**Status 2026-12-07 (X-S07):** `ci.yml` runs `pnpm audit --audit-level high`; every `uses:`
in `.github/workflows/` is pinned to a commit SHA, kept current by Dependabot. `release.yml`
is the only publish path. It refuses a tag whose commit is not on `main` or whose version
differs from any of the three packages. A `build` job (read-only, no secrets, no dependency cache)
audits, runs the full gate and packs; a separate `publish` job in the `npm-publish`
environment holds `id-token: write` and the token, installs nothing, and runs
`npm publish <tarball> --provenance`. The first publish uses a short-lived token stored in
that environment, because npm sets up trusted publishing per package, after it exists;
trusted publishing then replaces it and the packages disallow tokens. The registry rejects
`--provenance` from a private repository, so `build` stops first if the repo is private.
Who may push a `v*` tag is not enforced by the workflow: that is a tag ruleset plus the
environment's required reviewer (human). The repository is public since
2026-12-27. Still open (human): the npm org with 2FA, the tag ruleset and environment, the
first publish, and private vulnerability reporting turned on and monitored.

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

**T-10 Fixtures that repeat user actions.** `safeClick` re-clicks when it observes no
reaction within `reactionMs`. A click whose effect is delayed or invisible (debounced
submit, beacon, WebSocket message) is then sent twice. Against a staging backend that is a
duplicate order, payment or email; against shared environments it is data the team did not
ask for. Reproduced in the 2026-11-30 review (2 orders from one call).
→ **D-6:** a fixture that acts on the page fails safe: it never repeats an action that may
already have taken effect. **Built in M1-S11:** `safeClick` waits until something can
receive the click (a listener on the composed path up to `document`, or a native action),
then clicks exactly once and never again. Evals: `/double-submit` (exactly one order) and
`/busy-dead` (a dead button is refused, not clicked).

**T-11 Instrumentation that changes page behavior.** Wrapping `fetch`, XHR and `history` and
(from M1-S11) `addEventListener` can change how an app or its SDKs behave (identity checks,
`toString()`, double patching).
→ Response: wrappers are transparent Proxies where possible (X-S02); every new hook gets a
hardening eval like the `fetch-replaced` and `foreign-global` scenarios, and the init
script's overhead stays inside P-1. The listener hook (M1-S11) calls the original first,
so a bad receiver throws exactly as before, and its eval checks `toString()`, duplicate
adds, removes of listeners never added, and mismatched capture flags.

## Rules for agents (enforced in review)

1. No `eval`, `new Function`, `vm.runInContext` anywhere in `packages/*/src` after X-S01.
2. No outbound network calls from any package.
3. Nothing in the init script reads request headers, bodies, cookies, or storage. (M1-S08:
   it also keeps EventSource/WebSocket URLs, cut at `?`/`#` like request URLs, to list open
   streams in appIdle's timeout message; messages on those streams are never read.)
4. Files written by Playnium: only under `.playnium/`, `playnium-report/`, or `testInfo.outputPath()`.
   One exception (M4-S05, pending human approval): the reporter appends its job summary to
   the file named by `GITHUB_STEP_SUMMARY`, which GitHub Actions creates and reads (rule 8);
   the content is redacted error headlines, locators and titles, clipped and escaped.
5. Shell commands: fixed argv only, never interpolated.
6. New dependency = FLAG with written justification; runtime dependency in fixtures = BLOCK.
7. Secrets are never logged, attached, or written. If a value could be a secret, it is redacted or omitted.
8. Nothing is written to disk that no code path reads back (a write-only secret is pure risk).
9. A fixture never repeats a page action that may already have taken effect (D-6).

## Disclosure

`SECURITY.md` at the repo root: report through GitHub private vulnerability
reporting; we acknowledge within 2
business days and fix critical issues before any other work.
