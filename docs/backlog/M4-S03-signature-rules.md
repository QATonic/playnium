---
id: M4-S03
title: Error-signature rules — expand normalization with tests
module: 4
epic: clustering
status: in-progress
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

- [ ] Pair test: two `toBeVisible()` failures on different locators stay distinct; the same locator with different timeouts clusters
- [ ] The `Locator:` line goes through the redactor before it is stored (test with an email in a `getByText`)
- [ ] ≥ 6 new rules, each with a pair test
- [ ] A corpus test: `test/fixtures/errors.txt` (≥ 30 real error first-lines, anonymized) clusters into ≤ 8 signatures and no two semantically different errors share one — reviewed by a human once, then frozen as a snapshot
- [ ] `errorSignature` runtime ≤ 50 µs per call (bench in `performance.md`)
- [ ] `pnpm gate` green
