# Playnium — working rules for Claude Code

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

## Repo map

- `packages/fixtures` — `@playnium/fixtures`: `appIdle`, `gotoReady`, `safeClick`,
  strict-mode explainer, `test` export that bundles them.
- `packages/reporter` — `@playnium/reporter`: run history (`.playnium/history.jsonl`),
  flake scoring, failure clustering, HTML report.
- `examples/flaky-demo` — a deliberately flaky app plus `naive.spec.ts` (expected to
  fail) and `playnium.spec.ts` (expected to pass). This is the eval harness.
- `docs/` — the spec layer. **Read `docs/README.md` first.** PRDs in `docs/prd/`, one
  story per file in `docs/backlog/`, `plan.md`, `testing.md`, `security.md`, `performance.md`.
- `ROADMAP.md` — the nine modules at a glance. Detail lives in `docs/prd/`.

## Workflow

- **Start every coding session with `/pick-story`.** It picks the next unblocked story,
  branches, and walks the acceptance criteria. One session = one story.
- Use **plan mode** for any change touching more than one package or any exported API.
- Before marking a story done: `pnpm gate` must pass (typecheck, build, unit tests,
  internals check, backlog validation, eval).
- Keep PRs small: one story per PR. Story status changes in the same PR.
- Docs live next to code (`packages/*/README.md`). Update them in the same PR.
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
