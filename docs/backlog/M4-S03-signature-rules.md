---
id: M4-S03
title: Error-signature rules — expand normalization with tests
module: 4
epic: clustering
status: done
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Current rules cover numbers, hex, paths, element counts. Partner suites will surface
patterns we have not seen (UUIDs in locators, timestamps in text, locale strings).

## Scope

Add rules for: UUID v4, ISO timestamps, `nth=N`, `#id-<digits>`, quoted dynamic text in
`toHaveText` diffs (keep the matcher, drop the values), and Playwright "Call log" blocks.
Each rule = one entry in `RULES` + one unit test pair (cluster / stay distinct).

**Locator-aware signatures (review 2026-11-30).** The signature is built from the first
line only, and current Playwright puts the target on a later line
(`expect(locator).toBeVisible() failed` / blank / `Locator: getByText('x')`). So every
`toBeVisible()` failure in a suite lands in one cluster. Build the signature from the first
line **plus** the normalized `Locator:` line when present; redaction (M4-S06) must run on
that line too.

## Acceptance criteria

- [x] Pair test: two `toBeVisible()` failures on different locators stay distinct; the same locator with different timeouts clusters
  (`test/signature.test.ts`, "locator-aware: …"; red on the old code first, commit 0280cf7)
- [x] The `Locator:` line goes through the redactor before it is stored (test with an email in a `getByText`)
  (`test/redact.e2e.test.ts`: a real Playwright run; history stores `getByText('[redacted:email]')`, and no output file contains the address)
- [x] ≥ 6 new rules, each with a pair test (UUID, ISO timestamp, URL, `host:port`, `nth`, `#id-<digits>`;
  plus the structural target rules: `Locator:` line, Call log `waiting for`, expect values dropped)
- [x] A corpus test: `test/fixtures/errors.txt` (≥ 30 real error first-lines, anonymized) clusters into ≤ 8 signatures and no two semantically different errors share one — reviewed by a human once, then frozen as a snapshot
  (`test/corpus.test.ts`: 32 entries, 8 signatures; snapshot approved by the human on PR #33, 2026-12-13)
- [x] `errorSignature` runtime ≤ 50 µs per call (bench in `performance.md`): corpus 1.7–2.9 µs; 4,000-char
  lines 9–47 µs (first line, every rule firing, or a `Locator:` line), all medians under 50 µs
- [x] `pnpm gate` green (107 + 103 unit tests, eval 59/59; `eval:stress` 177/177)

## Notes

- The corpus (`test/fixtures/errors.txt`) is semi-synthetic: six kinds are Playwright 1.63
  message shapes captured from a throwaway project of deliberate failures, with the volatile
  values varied by hand; two kinds are hand-written application errors. Its 32 entries make
  8 signatures, frozen in `errors.snapshot.txt`; the human approved the snapshot on PR #33
  (2026-12-13). A rule change that moves any of them fails the test and needs a new review.
- Action timeouts (`locator.click: Timeout …`) have no `Locator:` line; their target comes
  from the Call log's first `waiting for` entry. Same bug as `toBeVisible()`, same fix: the
  story's "Call log" rule.
- A word boundary before `Error:` so `TimeoutError:` keeps its class name (it read
  `Timeoutlocator.click` before).
- Cold review: locators get a smaller rule set (only run-time values: UUIDs, timestamps, hex
  ids, `nth`, generated ids of 3+ digits), so `getByText('Error 404')` and `'Error 500'` stay
  apart; a long chained locator keeps both ends; `errorTarget` cuts each line to 4,000 chars
  and uses only linear-time patterns (a 100,000-space line took 3 s before).
- `summary.json` clusters stay `{ head, count }`; adding the locator there widens a public
  output. Raised in PR #33; the human approved the PR without asking for it, so it stays out.
