# PRD 02 — Visual regression (epic level)

**Status:** draft · **Order:** 8th · **Package:** `@playnium/visual`

## Problem (verified)

Playwright's `toHaveScreenshot` is pixel-strict. Baselines made on macOS fail on Linux CI
because font rendering and anti-aliasing differ; even two identical M1 machines can
diverge. Binary baselines cannot be reviewed in a PR diff.

## Epics

| epic | outcome |
|---|---|
| E2.1 Normalized renderer | a container-pinned render path (fonts, GPU flags, DPR) so baselines are generated and compared in one environment regardless of where tests run |
| E2.2 PR review app | side-by-side, slider, and perceptual diff posted to the PR with approve/reject that updates the baseline |
| E2.3 Component-scope guidance | linter warning on full-page snapshots over N px with a suggested element scope |

## Non-goals

A hosted screenshot service (that is a Module 4 paid-layer decision). Replacing `toHaveScreenshot`.

## Gate to start

Two partners report visual flake as a top-3 pain.
