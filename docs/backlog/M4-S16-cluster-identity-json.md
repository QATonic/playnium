---
id: M4-S16
title: Cluster identity in summary.json
module: 4
epic: clustering
status: in-progress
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

- [ ] Two failures with the same headline on different locators have different IDs and the right counts. Red on 0.1.0: indistinguishable
- [ ] IDs do not depend on test order, and are equal across runs that differ only in a normalized value (a UUID)
- [ ] An error with no locator gives `locator: null`
- [ ] A secret in a locator, builtin or by custom `redact` pattern, is in neither field
- [ ] A very long locator is clipped in the output without changing the ID
- [ ] The README documents the fields, when IDs change, and drops the limit
- [ ] `pnpm gate` green

## Out of scope

- Changing how failures are clustered.
