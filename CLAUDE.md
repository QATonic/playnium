# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Playnium is a companion layer for Playwright. It makes suites stable, observable, and
agent-ready. **We improve Playwright; we never replace or fork it.** Every package is a
thin extension on public Playwright APIs.

## Non-negotiables

1. **Never patch Playwright internals.** Only `test.extend()`, the `Reporter` interface,
   `addInitScript`, public `Page`/`Locator` APIs, and CLI wrapping. If a feature needs
   `playwright-core/lib/*`, stop and propose an upstream PR instead.
2. **Every fixture ships with a red-to-green eval.** A scenario in `examples/flaky-demo`
   must fail with plain Playwright and pass with the fixture. No eval, no merge.
3. **Test-first.** Write the failing eval scenario, then the fixture, then make it green.
4. **No arbitrary sleeps** anywhere in Playnium code or evals. `waitForTimeout` is banned.
5. **Framework-agnostic by default, framework-aware by detection.** Hydration detection
   supports React/Next, Vue/Nuxt, and a documented `data-playnium-ready` contract. Add
   detectors; never hardcode an app.
6. **Zero runtime dependencies in `@playnium/fixtures`.** Peer-depend on `@playwright/test`.
   The reporter may use Node built-ins only.
7. **Public API surface is a human decision.** Propose signature changes in the plan; do
   not rename or widen exported APIs on your own.
8. **Honest naming.** A function is called what it does. `appIdle`, not `smartWait`.

## Commands

pnpm 10 workspace (`packages/*`, `examples/*`) orchestrated by turbo. Node >= 20; the gate's
`examples/frameworks` eval needs what Angular 22 needs: `^22.22.3 || ^24.15.0 || >=26`.

```bash
pnpm install
pnpm --filter @playnium/example-flaky-demo exec playwright install chromium   # once

pnpm gate              # the merge bar; exactly what CI runs
pnpm build             # tsup, all three packages -> dist/ (ESM + CJS + d.ts)
pnpm typecheck
pnpm eval              # run flaky-demo, then enforce the red-to-green contract
pnpm eval:stress       # the same suite at --repeat-each=3 --workers=8; CI runs it after the gate
pnpm lint              # build @playnium/eslint-config, then lint the repo with it
pnpm check-internals   # forbid Playwright internals / prototype patches / eval in packages/*/src
pnpm backlog validate  # also: next | list | set <id> <status>
pnpm bench             # build, then measure performance.md's budgets; --check, --only P-2,P-4
```

`gate` = typecheck → build → fixtures, reporter and eslint-config unit tests → lint → check-internals → backlog validate → eval.
`pnpm bench` is not in the gate: CI runs `pnpm bench --check` nightly (`.github/workflows/bench.yml`).

Single tests:

```bash
# unit tests (node:test via tsx; same form for @playnium/fixtures); narrow with --test-name-pattern
pnpm --filter @playnium/reporter exec node --test --import tsx test/signature.test.ts

# one eval scenario (projects: naive | playnium | suite-options | api-only)
pnpm --filter @playnium/example-flaky-demo exec playwright test --project=playnium -g "hydration"
```

Things that will trip you up:

- The demo consumes `@playnium/*` through `workspace:*` → `dist/`. **Rebuild (`pnpm build`)
  after editing `packages/*/src`** before running the demo directly, or you test stale code.
- `pnpm lint` lints the repo with its own preset (`eslint.config.mjs`, which imports
  `packages/eslint-config/dist`). The Playwright rules apply to `examples/*/tests` only (the
  packages' unit tests use `node:test`); the evals turn off the web-first assertion rules,
  because they assert a post-condition once on purpose.
- `@playnium/fixtures` unit tests cover pure code (aka parser, report rendering, source
  greps) plus page-side source run in `node:vm` against fakes (`handledRule`, the init
  script's request bookkeeping). Anything that needs a real page is covered by the eval harness.
- Locally the demo server (port 4310) is reused if already running; restart it after
  changing `server.ts` or `public/*.html`.
- `check-eval.mjs` requires a minimum number of expected outcomes, so `-g` runs only make
  sense with plain `playwright test`, not `pnpm eval`. For `--repeat-each=N`, pass the same
  `--repeat-each=N` to `check-eval.mjs`: it scales both floors (`eval:stress` does this, via
  `scripts/stress.mjs`, writing to `playnium-report-stress/` and its own history file).
- **Known issues:** the review table in `docs/plan.md` ("Review 2026-11-30") lists every
  confirmed defect with its story. Don't fix one in passing; it has a story with
  acceptance criteria.

## Architecture

### Fixtures: one init script, three consumers

`initScript.ts` is a string injected with `context.addInitScript`. It installs
`window.__playnium` (frozen; `__v: 1`, `pending()`, `quietFor()`, `counters()`, `handled()`, `setIgnore()`, `setLongLived()`)
by wrapping fetch/XHR, counting DOM mutations, counting history navigations, and noting which nodes have click-type listeners. This
object is the **browser-side contract** every helper polls through `page.waitForFunction`:

- `appIdle` — no pending app requests (ignoring `ignore` patterns and anything older than
  `longLivedMs`, i.e. streams) and `quietFor() >= quietMs`.
- `gotoReady` — detector chain: `readySignal` option → `data-playnium-ready`/`data-hydrated`
  attribute → React fiber keys → Vue `__vue_app__` → fall back to `appIdle`. Returns the
  name of the detector that fired. New frameworks are new entries in this chain. The
  page-side rule is `frameworkState.ts` (a string, unit-tested in `node:vm`): a framework is
  present only on a fingerprint, never an element id; no fingerprint → `appIdle` at once; a
  fingerprint that never hydrates → `hydrationTimeout`, then a `playnium:gotoReady` annotation.
- `safeClick` — poll `handled(el)` (a click-type listener on the composed path up to
  `document`, or a native action; the rule is `handledRule.ts`) for up to
  `reactionMs × attempts`, click exactly once, then report what `counters()` and requests
  show within `reactionMs`. Never re-clicks (`docs/security.md` D-6); no handler + `strict`
  → throws without clicking. `window` is deliberately off the path: Playwright adds its
  own hit-target listeners there.

Each helper is a standalone function taking `page`/`locator` (usable without the fixture
via `installPlaynium(page)`). `index.ts` wraps them with `test.extend()`, merges per-call
options over the `playnium` option fixture, read through `resolvePlayniumOptions` (`options.ts`:
the project's `use.playnium` deep-merged with a file-level `test.use`, M1-S14), and installs
the init script by overriding Playwright's `context` fixture. There is no auto fixture: a
test that uses only `request` launches no browser (P-10, the `api-only` eval project). A
`page` override instruments the page's context too when a user's `context` override
bypassed ours (a `WeakSet` of our contexts). The strict-mode explainer runs in the
`context` teardown (pages are still open there), or in the `page` teardown in that bypass
case: it parses the `aka` locators out of Playwright's error text, picks the first page
where one resolves (`count()`, which does not wait), re-resolves them there, and attaches
`playnium-strict-mode.md`.

Every helper treats a missing `window.__playnium`, or one whose `__v` is not 1, as "don't block" (e.g. `about:blank`, or a page that owns that name),
so changes to the init script's shape must stay backward-safe with that assumption.

`auth.ts` is the one fixture with no browser side: `index.ts` overrides Playwright's
`storageState` option and, when `playnium.auth.login` is set, returns a session that a
module-level memo creates once per worker process (keyed by login function, then cache
file path, though nothing is written to disk since M1-S16). A deliberate-failure
eval case for it must be declared as `test.fail(title, body)`: setup fails before a
`test.fail()` inside the body can run.

`isolation.ts` backs the only worker-scoped fixture. Its hooks come from `playniumWorker`,
a separate worker-scoped option, because a worker fixture cannot read the per-test
`playnium` option. Its teardown-after-failure eval case starts a nested Playwright run
under `examples/flaky-demo/.tmp-nested-*` (`nestedRun` in `playnium.spec.ts`, also used by the strict-mode explainer eval): only an unexpected failure ends a worker.

`strictMode.ts` parses Playwright's `aka` chains with `akaParser.ts` (no evaluation).
X-S01 is `done`, so `check-internals` fails the build on `new Function`/`eval` in
`packages/*/src`. Its `allowUntil` rules key off story status: a story merged while still
`review` leaves its guard in warn mode.

### Reporter: collect → append → analyze → render

`index.ts` (the `Reporter` class) builds one `TestRecord` per test across retries in
`onTestEnd`, keyed `project::file::titlePath` (one record per `--repeat-each` repetition,
same `id`). In `onEnd` it appends a `RunRecord` line to
`.playnium/history.jsonl` (`store.ts`, append-only, next to the Playwright config; each line
carries `schema`, `read` skips newer ones; CI restores and saves it with `actions/cache`), prunes
it past `history.maxRuns`/`maxBytes` (M4-S07: the one rewrite, atomic, never below the runs
read), reads the last `window` runs from the end of the file (`tail.ts`; the current run is
always the one in memory, never "the last line", M4-S15), and passes them
through pure functions:

- `signature.ts` — ordered regex `RULES` that strip volatile detail from the first error
  line and from the target locator (`Locator:` line, or the Call log's first `waiting for`;
  `index.ts` redacts it first); the result is the clustering key. Every rule needs a pair
  unit test (see `docs/testing.md`); `test/fixtures/errors.txt` is a frozen corpus whose
  signatures are snapshotted (`UPDATE_SNAPSHOT=1` rewrites it, then a human reviews).
  `clusterId` hashes the signature for `summary.json` (M4-S16): a rule change that moves
  signatures bumps `SIGNATURE_VERSION`.
- `analyze.ts` — flake score = (retried-to-pass, or flipped vs. the test's previous run of
  the same commit with both runs clean) / runs seen; `category: 'infra'` records (`infra.ts`,
  matched by message) are skipped everywhere; always-failing is *broken*, not flaky. Clusters group the latest run's unexpected
  failures by signature.
- `html.ts` — single-file report; also writes `summary.json`. Failed tests list their
  attachments (`attachments.ts`): links relative to the report, Playnium markdown inline.
- `decision.ts` — the run's one decision (M4-S13): `decide` turns status, failures, vetoes and policies
  into `effectiveStatus` and ordered `reasons`; `onEnd` returns its `override`, and every output
  renders it. A new way to pass or fail a run goes through it.
- `unawaited.ts` — `onStepBegin`/`onStepEnd` track open `expect` steps per attempt; one still
  open at `onTestEnd` was not awaited (M1-S07). Listed in the report, never in history;
  `unawaited: 'error'` fails the run from `onEnd`.
- `githubSummary.ts` — when `GITHUB_STEP_SUMMARY` is set, appends a markdown summary for the
  run page. Nested Playwright runs in tests and evals delete that variable.
- `quarantine.ts` — `.playnium/quarantine.json` (M4-S02): quarantined failures go to
  `totals.quarantined`, out of clusters; `shouldPass` turns a run whose only failures are
  quarantined into passed from `onEnd` (`quarantine.gate`), unless `veto.ts` finds an
  infrastructure or shared-hook failure on any attempt (M4-S11, M4-S12). `cli.ts` is the `playnium` bin
  (`quarantine add|remove|list`); it is the only writer of that file.

Outcomes use Playwright's `test.outcome()`: an expected failure (`test.fail()`) counts as
**passed** and is never clustered; a `test.fail()` that passes is an unexpected failure.

### Eval harness: how red-to-green is enforced

`examples/flaky-demo` is a zero-dependency `node:http` server; each page reproduces one
pain point. Scenarios must be **event-gated**: the failure window opens on something the test
causes, never on a timer started at page load (`docs/testing.md`, Layer 2). Evals assert the
post-condition synchronously so a no-op fixture would fail them. Four Playwright projects:

- `naive` (`naive.spec.ts`, plain `@playwright/test`) — every test is `test.fail()`.
- `playnium` (`playnium.spec.ts`, `@playnium/fixtures`) — every test must pass.
- `api-only` (`api-only.spec.ts`) — the browser executable path does not exist, so any
  test that launches a browser fails; proves page-free tests stay page-free (M1-S15).
- `suite-options` (`suite-options.spec.ts`) — project-level `playnium` (auth + ignore);
  file-level `test.use({ playnium })` must keep the keys it does not set (M1-S14).

`pnpm eval` runs all four, then `scripts/check-eval.mjs` reads the **Playnium reporter's own
`summary.json`** and fails on any unexpected outcome or if expected outcomes drop below a
hard-coded floor (`MIN_PASSED`). It also reads Playwright's JSON report
(`test-results/eval-report.json`): each naive case declares its expected error with
`failsWith(/…/)`, and a failure for any other reason fails the eval (`MIN_REASON_CHECKS`). It also fails if `.playnium/auth/` is not empty after
the run (M1-S16: the auth session never touches disk). Consequences: the reporter is in the eval's critical path; a naive test
that starts passing fails the gate (human decision needed); and the floor in
`check-eval.mjs` should rise when scenarios are added. Retries are 0 by design.

`pnpm eval` then runs `examples/frameworks` (X-S06, X-S08, X-S09): real React, Vue and Angular SSR pages for
`gotoReady`'s detectors, in their own package so flaky-demo stays zero-dependency. Its
`scripts/check-eval.mjs` reads Playwright's JSON report (no Playnium reporter), same contract.

### Backlog as data

Stories are `docs/backlog/<id>-*.md` with validated frontmatter (`status`, `agent`,
`blocked-by`, …). `scripts/backlog.mjs next` picks the first `todo` story whose blockers are
`done`, in the order of the "Story order" section of `docs/plan.md`. A story marked `done`
with unchecked `- [ ]` criteria fails validation, as does a story file that is not listed
in "Story order" (or vice versa) — and validation is part of the gate. Change status
with `pnpm backlog set`, not by hand.

## Repo map

- `packages/fixtures` — `@playnium/fixtures`: `appIdle`, `gotoReady`, `safeClick`,
  strict-mode explainer, `test` export that bundles them.
- `packages/eslint-config` — `@playnium/eslint-config`: flat config on
  `eslint-plugin-playwright` plus `playnium/no-playwright-internals`.
- `packages/reporter` — `@playnium/reporter`: run history (`.playnium/history.jsonl`),
  flake scoring, failure clustering, HTML report, quarantine and the `playnium` CLI.
- `examples/flaky-demo` — a deliberately flaky app plus `naive.spec.ts` (expected to
  fail) and `playnium.spec.ts` (expected to pass). This is the eval harness.
- `examples/frameworks` — real React/Vue/Angular SSR pages (deps: react, react-dom, vue,
  Angular 22, esbuild) for `gotoReady`'s framework detectors; part of `pnpm eval`.
- `docs/` — the spec layer. **Read `docs/README.md` first.** PRDs in `docs/prd/`, one
  story per file in `docs/backlog/`, `plan.md`, `testing.md`, `security.md`, `performance.md`.
- `ROADMAP.md` — the nine modules at a glance. Detail lives in `docs/prd/`.

## Workflow

- **Sync first:** `git fetch && git switch main && git merge --ff-only origin/main`. A local
  `main` once sat 5 merged PRs behind `origin/main`, and work was reviewed against stale code.
- **Start every coding session with `/pick-story`.** It picks the next unblocked story,
  branches, and walks the acceptance criteria. Stories are batched: several on one branch,
  one PR (see below).
- A story with a **Decision needed** section touches the public API: present the options in
  plan mode and wait for the human's pick before implementing.
- Use **plan mode** for any change touching more than one package or any exported API.
- Before marking a story done: `pnpm gate` must pass (typecheck, build, unit tests,
  internals check, backlog validation, eval).
- **Batch stories, one PR per batch** (human decision, 2026-12-13): finish several stories on
  one `batch/<…>` branch, by default the rest of a milestone in Story order, then open one PR.
  Each story still gets its own commits, red tests first, gate + `eval:stress`, cold review and
  `status: review`. Stop the batch early when a story needs a human decision (a **Decision
  needed** section or a public API change). After approval, one last commit sets every story
  in the batch to `done`, and the PR is merged only once they all say `done`
  (`docs/plan.md`, session protocol step 6).
- Docs live next to code (`packages/*/README.md`). Update them in the same PR.
- Releases: `/release` prepares the commit and the `vX.Y.Z` tag; a human pushes the tag and
  `.github/workflows/release.yml` publishes with provenance. Nobody publishes from a laptop.
- CI also runs `pnpm audit --audit-level high` (not part of `gate`). Every `uses:` is pinned
  to a full commit SHA with the tag in a comment; a new action must be pinned the same way.
- Commit messages: `feat(fixtures): add safeClick dead-click guard`.
- PRDs are human-owned. Propose changes in a PR description; never edit `docs/prd/` in a story branch.

## Agents (see `.claude/agents/`)

- `fixture-author` — implements fixtures in `packages/fixtures` with evals.
- `reporter-dev` — implements reporter features and the HTML report.
- `docs-writer` — READMEs, examples, changelog. Never touches `src/`.
- `cold-reviewer` — reviews a diff it did not write. Run before every merge.

## Skills (see `.claude/skills/`)

- `/pick-story` — the session loop: pick → branch → implement → gate → PR.
- `/write-fixture` — scaffold a fixture + eval scenario + README section.
- `/add-demo-scenario` — add a new flaky pattern to the demo app.
- `/release` — version bump, changelog, build, publish dry-run.

## Style

TypeScript strict. ESM source, dual CJS/ESM output via tsup. Named exports only.
Prefer small pure functions; keep browser-side init scripts in template strings with
no external imports. Comments explain *why*, not *what*.
