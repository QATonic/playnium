---
id: M4-S16
title: Cluster identity in summary.json
module: 4
epic: clustering
status: review
size: S
agent: reporter-dev
blocked-by: [M4-S15]
prd: docs/prd/04-reporting.md
---

## Why

Ticket R06 of the external review of 0.1.0. `summary.json` lists a cluster as `head` and
`count` only, so two clusters with the same error on different locators look identical to a
CI consumer, while the HTML tells them apart. The README lists it as a limit.

## Scope

- Each cluster in `summary.json` gains an ID and its locator, from the same signature and
  target the HTML uses (already redacted and normalized). `head` and `count` stay.
- The ID is a short hash (`node:crypto`) of the signature, with a version prefix that changes
  when the signature rules do.

## Decision needed (public `summary.json` shape: human)

- **A. `clusterId: string` and `locator: string | null` (recommended),** the review's names.
- **B. Expose the raw `signature` string instead of a hash.** Readable, but long, and it makes
  the internal format public.

## Acceptance criteria

- [x] Two failures with the same headline on different locators have different IDs and the right counts. Red on 0.1.0: indistinguishable
- [x] IDs do not depend on test order, and are equal across runs that differ only in a normalized value (a UUID)
- [x] An error with no locator gives `locator: null`
- [x] A secret in a locator, builtin or by custom `redact` pattern, is in neither field
- [x] A very long locator is clipped in the output without changing the ID
- [x] The README documents the fields, when IDs change, and drops the limit
- [x] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Changing how failures are clustered.

## Notes

**Decision (human, 2026-12-28): A.** `clusterId` and `locator`.

**As built.**
- `clusterId(signature)` in `src/signature.ts`: `v1-` and the first 12 hex digits of a SHA-256.
  Internal, not exported from the package.
- `locator` is `signatureTarget` of the signature, the text the HTML report shows.
- `test/corpus.test.ts` pins one id over an example of each rule, clip and builtin redaction, and
  fails when a change moves any of them without a new `SIGNATURE_VERSION`. A new rule, or a
  change no example shows, is not caught: the comment on the constant says so.
- Two long locators that differ only between the first 60 and the last 99 characters are one
  cluster and have one id (older than this story; now in the README).
- Cold review found two bugs, fixed here with tests. A locator line cut at 4,000 characters could
  show half of a secret, which no rule matches: older than this story, but this story would have
  put it in `summary.json`. And two clusters differing only in a halved emoji had one id.
