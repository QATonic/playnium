# Performance budgets

**Last reviewed:** 2026-11-30 (CTO review) · **Enforced by:** `pnpm bench --check`, nightly in CI (`.github/workflows/bench.yml`, X-S03) for P-1 to P-8; the eval, on every gate run, for P-9 to P-11.

Playnium must never be the reason a suite got slower. Budgets are numbers; each has a
benchmark. `scripts/bench` (X-S03) parses the table below, so this file is the source of truth:
every `≤ <n> <unit>` before a note in parentheses is a limit, and a row with no bench fails
`--check` unless the eval enforces it (P-9 to P-11).

<!-- bench:table -->
| id | what | budget | measured on |
|---|---|---|---|
| P-1 | init-script overhead per page load | ≤ 2 ms median | `/busy-network`, 20 loads, Chromium headless |
| P-2 | `onTestEnd` per test | ≤ 1 ms median | 5,000 synthetic results |
| P-3 | `renderHtml` at 5,000 tests | ≤ 2,000 ms; output ≤ 2 MB | fixture `RunRecord` |
| P-4 | `HistoryStore.read(20)` at 50 MB | ≤ 100 ms (met by M4-S07: 20–57 ms; was 95–118 ms) | generated file |
| P-5 | `errorSignature` | ≤ 50 µs per call | 10,000 calls, mixed corpus |
| P-6 | `appIdle` resolution latency after last request | ≤ `quietMs` + 60 ms | `/busy-network` |
| P-7 | `safeClick` overhead on a live click | ≤ 30 ms beyond `locator.click` | `/hydration` after hydration |
| P-8 | history file growth | ≤ 40 KB per 100 tests per run (raised from 10 KB by the human on 2026-12-14, X-S03: the record shape cannot reach 10 KB; measured 29.2 KB) | measured from `history.jsonl` |
| P-9 | `gotoReady` on a page with no framework fingerprint | ≤ `quietMs` + 1,000 ms after `load` (met by M1-S13: median 295 ms, p90 321 ms over 20 loads of `/plain-app` with `#app`/`#root`; was 10,089 ms); asserted per eval run | `/plain-app` |
| P-10 | browser launches for a test that uses only `request` | 0 (met by M1-S15: the `api-only` project runs with a browser path that does not exist; was 1 per worker plus a page per test) | API-only eval project |
| P-11 | eval suite at `--workers=8` | 0 unexpected outcomes over `--repeat-each=10` (met by X-S04: 3 × 330/330 on 2026-11-30; was 3/15 red on `-g hydration`) | `pnpm eval:stress` |
<!-- /bench:table -->

## Design rules that keep us inside budget

- **Init script does no work on the hot path.** Counters increment; nothing allocates per
  mutation beyond the integer. `MutationObserver` filters are a few comparisons. No
  per-request objects beyond the Map entry, removed on completion.
- **`onTestEnd` is O(1).** Push a status, add a duration, compute one signature. All
  cross-test analysis lives in `onEnd`.
- **`onEnd` reads a window, not the file.** `read()` reads from the end and stops at the runs it needs (M4-S07).
- **HTML is text, not a framework.** No bundled JS; the report is a string template.
  Attachments are linked, not embedded (M4-S04).
- **Polling intervals are explicit.** `waitForFunction` polling is 25–50 ms; never tighter.
- **Pay only for what the test uses.** A fixture that a test does not request must not launch
  a browser, open a page or wait (M1-S15: Playnium has no auto fixture; it overrides `context`
  and `page`). Auto fixtures are for zero-cost hooks only.
- **No silent full-timeout waits.** A heuristic that can only fail by timing out (framework
  detection) needs an early exit and an annotation when it does time out (M1-S13).

## How to bench a change

```bash
pnpm bench                  # builds, runs every bench, prints a markdown table
pnpm bench --check          # exits 1 on any budget breach (what the nightly job runs)
pnpm bench --only P-2,P-4   # only the benches those budgets need
```

The benches: `packages/reporter/bench/budgets.bench.ts` (P-2, P-3, P-4, P-5, P-8, from
`src`) and `examples/flaky-demo/bench/browser.bench.ts` (P-1, P-6, P-7: the demo server on a
free port, headless Chromium, `@playnium/fixtures` as built). Results also go to
`bench-results.json` (with the machine they ran on) and, in CI, the job summary.

Paste the table into the PR when a story touches `initScript.ts`, `safeClick.ts`,
`appIdle.ts`, `reporter/src/index.ts`, `store.ts`, `html.ts`, or `signature.ts`.

First runs (X-S03, Windows 11, 2026-12-14): P-1 0.4–1.5 ms, P-2 0.004–0.007 ms (p95
0.02–0.04 ms), P-3 372–387 ms and 1.07 MB (the whole `onEnd` at 5,000 tests, 20 runs, inline
markdown and attachment links), P-4 20–29 ms, P-5 2.2–3.3 µs, P-6 288–298 ms (quietMs 250),
P-7 8–11 ms, P-8 29.2 KB per 100 tests, all within budget. P-1 and P-7 check that the init
script is on the page and that every `safeClick` saw its click's mutation, so neither can
pass by measuring nothing. P-8 was 10 KB until this first run: a passing test's record is
267 bytes with typical names, 93 of them JSON key names, and the id repeats project, file
and title, so 10 KB could not be met. The human raised it to 40 KB rather than change the
record (M4-S07's 50 MB cap now bounds the file whatever a run weighs).

## Known costs we accept

- M1-S07's unawaited-assertion tracking runs in the reporter, not the test: per step event,
  one string compare, and a Set add/delete for `expect` steps; per attempt, `take()` over its
  still-open steps. Manual bench (`packages/reporter/bench/unawaited.bench.ts`), Windows 11,
  median of 15 runs: 0.12 µs per step event, 8.7 µs per attempt with 4 open steps (budget:
  0.1 ms per tracked call).
- `gotoReady`'s React detector scans up to 200 nodes to find the root (~0.3 ms), then walks
  the comments under it for Suspense/Activity boundaries and checks each boundary's elements
  (X-S08). It runs once when the page is ready, and on each 50 ms poll while it waits. Caps:
  10,000 comments, 200 boundaries, 20,000 sibling nodes per call. Manual bench
  (`packages/fixtures/bench/frameworkState.bench.ts`), Chromium, Windows 11, median of 15 × 20
  calls: 1.2 ms on a hydrated page with 100 boundaries × 50 elements and 800 text separators;
  3.0 ms at the caps (200 boundaries × 500 elements; the walk stops at 20,000 siblings).
- The strict-mode explainer re-resolves each candidate locator on failure only.
- M4-S01: an unnamed run (no `PLAYNIUM_RUN_ID`) costs nothing new in `onEnd`. A named run
  reads the history once more to look for its id (lines are filtered by substring and only
  matches are parsed), on top of `read()`; that is one run per CI pipeline, not per test.
  `onTestEnd` keeps two small maps per test (attempt start times, one entry per blob).
- M1-S08: the init script wraps the `EventSource` and `WebSocket` constructors (a Proxy
  `construct`, one array push per stream opened) and logs mutations in 50 ms buckets (one
  array push per busy 50 ms, at most 600 kept). The fetch/XHR wrappers are unchanged; the
  MutationObserver callback gains one comparison. Measured by hand (Chromium headless, 40
  interleaved loads per variant, init script before vs after M1-S08): init script median
  0.20 ms both (p90 0.20 / 0.30 ms, timer resolution 0.1 ms); 100,000 mutations in 2,000
  microtask batches, 30 runs each: median 106.3 ms before, 103.6 ms after (noise). P-1 holds.
- M1-S02 adds `request`/`response` listeners to contexts that start from a `playnium.auth`
  session: Playwright then delivers an event per request; only main-frame navigations do
  more (one `allHeaders()` read each). Contexts without `auth` are unchanged.
- M4-S02's quarantine runs in `onEnd` only: one pass over the records of the runs read
  (`max(window, 10)`), not entries × runs. Measured, Windows 11, 20 runs × 5,000 tests with
  100 entries: 7.6 ms per run. Counting tests that did not run walks the suite once, and only
  when the run did not pass (since M4-S13 with or without a quarantine file).
- M4-S13 reads the step tree of every failing attempt in `onTestEnd`, not only of quarantined
  tests: median 0.008 ms per failing attempt, 0.70 ms for one with 100 errors. P-2 0.010 ms and P-3 964 ms
  (`pnpm bench`, Windows 11).
- M4-S05 builds the GitHub job summary in `onEnd`, once per run, from the already computed
  scores and clusters: string operations on at most 10 rows, no file reads. Manual bench:
  66 µs per call for 20 clusters and 50 flaky tests, rendered up to a few times to fit 2 KB.
- M4-S04 records attachment references for failing attempts only and reads inline bodies in
  `onEnd`. Manual bench, Windows 11, 5,000 synthetic results with 3 attachments each, 500
  failing, median of 9: P-2 `onTestEnd` 7.9–8.9 µs per test (was 6.1); P-3 `renderHtml`
  4–5 ms and 730 KB with 500 inline 2 KB explanations (was 1 ms, 65 KB without them). Inline
  text is capped at 512 KB of escaped HTML per report, so the HTML stays inside 2 MB whatever
  the text contains. Attachment references are not written to history: P-8 is unchanged.
- M4-S10 keeps one record per `--repeat-each` repetition. Manual bench, Windows 11, 4,500
  synthetic results, median of 9: P-2 `onTestEnd` 2.2–2.6 µs per test (was 2.2); the flake
  scores and clusters over 20 runs of 4,500 records 8–10 ms (was 7–8), the repetitions of a
  run folded only when it has any; P-3 `renderHtml` under 1 ms. A `--repeat-each=3` run now
  stores three records per test (it stored one, and lost the others).
- `errorSignature` runs once per failing attempt, in `onTestEnd` (M4-S03 budget: 50 µs per
  call). Manual bench, Windows 11, median of 15 × 20,000 calls, three runs (`main` in brackets):
  the 32-entry corpus 1.7–2.9 µs (1.7); a 4,000-character first line, the reporter's cap,
  9–12 µs (22); a 4,000-char line where every rule fires (85 URLs, ids, paths) 41–47 µs (99);
  a 4,000-char `Locator:` line 26–34 µs (4, as `main` never read it). Each rule is skipped
  when the line lacks a substring it needs, a long locator is cut to its two ends before it
  is normalized, and `errorTarget` cuts each line to 4,000 chars and uses only linear-time
  patterns (a line of 100,000 spaces took 3 s in the first draft). A unit test holds the
  patterns by growth, not time (X-S11): under the cut, and on a long first line, an input 8×
  longer must not cost more than 3× per character.
- `gitInfo()` runs `git` once per run, in `onEnd`: `rev-parse` for branch and sha when CI env
  vars are absent, and always `status --porcelain --untracked-files=no` for the dirty flag
  (M4-S08; no shell, no optional locks, 10 s timeout). Measured on this repository, Windows 11,
  20 runs: all three calls median 123 ms (p90 152 ms), `status` alone 49 ms (p90 54 ms); once
  per run, after the tests. `isInfraFailure` costs ~1 µs per failing attempt in `onTestEnd`.
- M4-S07: `HistoryStore.read` reads from the end in chunks of 64 KB doubling to 8 MB, and stops
  at the runs it needs. Manual bench, Windows 11, generated 50 MB files, median of 15, two runs:
  200 runs × 1,300 tests `read(20)` 19.5–22.0 ms (whole-file reader 94.8–118.4 ms); 100 runs ×
  2,600 tests 51.4–56.6 ms (106.5–115.9 ms). Pruning costs, per run, in `onEnd`: under both
  caps, counting the runs scans the file for newlines without decoding it (33–45 ms at 50 MB;
  skipped when the size alone is over `maxBytes`); a prune copies the kept bytes once
  (68–128 ms at 50 MB), about once every 20 runs thanks to the 90% headroom.
  M4-S09's schema check scans newest-first and skips newer-schema lines without using up the
  window, so each skipped line costs one more parse. Manual bench (Windows 11, 200 tests per
  run, `window` 20, median of 15): 100 runs 10.9 → 10.8 ms, 1,000 runs 66.8 → 62.0 ms; with the
  last 20 lines from a newer schema 11.2 → 14.9 ms and 63.6 → 73.9 ms. Since CI now keeps
  history, the file grows by one line per CI run; M4-S07 caps it.
- M1-S11's `addEventListener` hook (manual bench, Windows 11, Chromium headless, `/busy-network`,
  40 interleaved loads per variant, two runs): init script ≤ 0.1 ms (timer resolution) for
  both versions; `load` median 10.7–10.8 ms vs 10.4–10.6 ms before the hook (no script:
  9.7–10.3 ms). P-1 holds. Each click-type `addEventListener` call costs ~0.5 µs more (10,000
  calls: 7.0–7.4 ms vs 1.6 ms); other event types take a `Set` lookup.
- M1-S12 makes `pending()` test the ignore patterns per in-flight entry on every 50 ms poll.
  Manual bench on `/busy-network` (20 runs): P-6 latency after the last request, median
  287 ms / p90 316 ms vs 269 / 315 ms on `main` (budget 310 ms median); P-1 `load` median
  11.7 vs 11.8 ms (40 interleaved loads). Within the 50 ms poll granularity.
- P-7 is breached, and was before M1-S11: on `/hydration` after hydration a plain click has a
  median of 36–41 ms and `safeClick` 89 ms (old) / 95 ms (new), i.e. ~50 ms of overhead
  against a 30 ms budget. The cost is round trips (one probe, the click, the reaction wait);
  the new version does the handler check and the counter snapshot in one. X-S03's bench
  should own this number. **Accepted by the human on 2026-12-01 until X-S03** (M1-S11 review).
  **X-S03's bench now owns it: 8–11 ms of overhead** (`safeClick` 40–53 ms vs a plain click
  32–44 ms, ten interleaved pairs on one hydrated page, each `safeClick` checked to report
  `mutation`). The ~50 ms above came from a manual setup that was not recorded; the bench's
  number is the one `--check` holds to. P-7 is met.
