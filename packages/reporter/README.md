# @playnium/reporter

A Playwright reporter that remembers. Run history, flake scoring across runs, and
failure clustering, in a single-file HTML report that reads fine on a phone.

**Problem.** Playwright's HTML reporter shows one run. It cannot tell you that a test
has failed 4 of the last 20 runs in three different ways, or that 40 failures tonight
are one strict-mode violation. Teams end up triaging logs by hand.

Playnium improves Playwright's reporting. Add it next to your existing reporters.

## Install

```bash
npm i -D @playnium/reporter
```

```ts
// playwright.config.ts
export default defineConfig({
  reporter: [
    ['list'],
    ['html'],
    ['@playnium/reporter', { outputDir: 'playnium-report' }],
  ],
});
```

Open `playnium-report/index.html` after a run. History accumulates in
`.playnium/history.jsonl`, appended to and capped (see [History size](#history-size)). In CI,
cache it: see [History in CI](#history-in-ci).

## What it computes

**Flake score** per test over the last `window` runs:
`(runs where the test retried-to-pass, OR flipped outcome vs. its previous run) / runs seen`,
where a flip counts only when both runs built the **same commit** (`git.sha`) and **neither
had uncommitted changes** (`git.dirty` is `false`, tracked files only). A flip across commits
is a regression or its fix; one next to local edits is an edit loop. A retry-to-pass always
counts. A test that fails every time is broken, not flaky — it scores 0 and shows in failures.

**`--repeat-each`**: every repetition is its own record (same `id`, `repeatEachIndex` set),
so totals, `summary.json`, the failure list and clusters count each one. For the flake
score the repetitions of one run are samples of one test: a pass and a fail among them is
one flaky event, and the run is one run seen. A cluster's `count` is failing repetitions;
its test list names each test once.

**Infrastructure failures** — the browser could not launch, its executable is missing, or
the worker process crashed — are recorded with `category: 'infra'` and set aside: they are
not runs seen, not flips, not in the trend, and not clustered. The report lists them in their
own "Infrastructure failures" section. The rules are in `src/infra.ts`, each with a pair test.

**Failure clusters**: failures in the latest run grouped by a normalized error
signature: the first line of the error plus the locator it is about. An expect failure
names the locator on its `Locator:` line, an action (click, fill, …) in the first
`waiting for …` entry of its Call log; both go through redaction before they are stored.
From the first line the reporter strips durations, pixels, URLs, UUIDs, ISO timestamps,
`host:port`, hex ids, long numbers, paths, element counts and attempt numbers. A locator is
written by the test author, so only what is generated at run time goes: UUIDs, timestamps,
hex ids, `nth` indexes, and the digits of generated ids with three or more (`#row-48214`,
not `#tab-1`). A long chained locator keeps both ends. Expected and received values never enter the
signature, so `toHaveText` on one locator with different values is one cluster, and
`toBeVisible` on two locators is two. Each cluster shows which tests hit it, the locator,
and how many past runs contained it.

**Pass-rate trend**: last 20 runs, with retries-to-pass counted as passes (they are
flagged separately as flaky).

**Attachments**: under each failed test, the report lists what Playwright attached to it,
per attempt. A file is a link relative to the report folder, so the links keep working when
the report moves together with `test-results/` (a CI artifact with both, say). A trace also
shows the command that opens it, from the folder of your Playwright config:
`npx playwright show-trace test-results/…/trace.zip` (only for a path of letters, digits and
`._/-`; any other path gets the link alone, since the command is meant to be pasted into a
shell). Playnium's own markdown (`text/markdown` attachments named `playnium-*`, such as the
strict-mode explainer's `playnium-strict-mode.md`) is shown inline, as plain text, up to
64 KB each and 512 KB of escaped HTML per report; past that it is a link. The references
(`TestRecord.attachments`: name, content type, path) are for this run's report only; neither
they nor the contents are written to history.

## Assertions nobody awaited

An `expect.poll` or `expect(fn).toPass()` without `await` keeps running after its test has
ended, and the test passes without its result. Playwright reports every assertion to
reporters as a step with the test's own line. In a test that passed, an assertion still
running when the test ended was, with one exception (`Promise.race`/`Promise.any`, below),
not awaited. The reporter lists those under **Assertions nobody awaited** in the HTML report, in
`summary.json` (`unawaited: [{ test, file, project, repeatEachIndex?, assertion, location }]`), on stdout and in the job
summary (M1-S07). It works for any `expect`, Playwright's own included, and adds nothing to
the test process. `unawaited: 'error'` turns a passed run into a failed one (exit 1).

```
[playnium] 1 assertion nobody awaited: Expect "poll toBe" at tests/cart.spec.ts:42
```

The ESLint preset's `missing-playwright-await` (`@playnium/eslint-config`) catches the same
mistakes before the run; this catches the ones lint cannot see, such as a helper that
returns an assertion's promise and a caller that drops it.

## Quarantine

A known-flaky test turns every run red until someone fixes it, so it gets a `.skip` that
nobody removes. Quarantine is the reviewable version (M4-S02): `.playnium/quarantine.json`,
next to your Playwright config, lists tests by the id the report shows
(`project::file::title › path`, the file relative to the config's folder, with `/` on every
OS, so one file serves Windows and Linux). A quarantined test **still runs** and still goes into
history; a failure of one counts in `totals.quarantined`, not `totals.failed`, is not
clustered, and by default does not fail the run.

1. **Suggest.** The report's Quarantine section (and `playnium quarantine list --suggested`)
   lists tests with a flake score of at least 30% over at least 5 runs, each with the command
   that quarantines it. Playnium never adds a test itself.
2. **A human adds it**, with a reason, and commits the change for review:
   ```bash
   pnpm exec playnium quarantine add "chromium::checkout.spec.ts::checkout › applies coupon" --reason "coupon service flakes, PAY-9" --owner payments
   ```
   `add` refuses an id that is in no run of `.playnium/history.jsonl` (a typo) and lists the
   nearest ids; `--force` adds it anyway (a test that has not run yet).
3. **Release.** A quarantined test that passed its last 10 runs since it was quarantined
   (every `--repeat-each` repetition, retries-to-pass not counted) is marked **ready to
   release** in the report and in `list`. Fix the cause, then `pnpm exec playnium quarantine remove "<id>"`.

The report shows each entry's since-date, reason, owner, its last 10 runs and this run's
outcome, and ids no recent run has (a renamed or deleted test). An id that 0.2.0 or older wrote on
Windows (`tests\a.spec.ts`) still counts, and the next `add` or `remove` saves it with `/`. If
the file has both forms of one test, the entry with `/` is used. Upgrade everyone on Windows
together: 0.2.0 and older do not match an entry with `/` there, so that test fails the run again. A quarantined test that failed
stays in the failed-tests list, tagged `quarantined`, with its attachments and trace.

**Commit the file.** `.playnium/` is usually gitignored for the history. A `!` exception has
no effect while the folder itself is ignored, so ignore its contents instead:

```gitignore
.playnium/*
!.playnium/quarantine.json
```

`summary.json` carries
`totals.quarantined` and `quarantine: { active, failed, readyToRelease, suggested, unknown }`.

**The exit code.** When every reason a run failed is a quarantined test, the reporter turns
the run's status into passed (exit 0) and says so on stderr, whatever `stdout` is. Not when:
- an error happened outside any test (global setup or teardown, a worker that crashed
  between tests, no tests found, `maxFailures` reached);
- any test did not run, by Playwright's own rule: the rest of a serial group, the tests after
  a failed `beforeAll`, a project whose setup dependency failed. A quarantined failure that
  keeps other tests from running still fails the run;
- a quarantined test failed for infrastructure reasons: the browser could not launch, a remote
  browser could not be reached, or the test's worker process crashed. An entry says the test is
  flaky, not that the machine may be broken. Recognized by message, like every infra failure
  ([Limits](#limits));
- a hook other tests share failed: `beforeAll`, `afterAll` or the teardown of a worker
  fixture. Playwright reports it on one test of the group, but an entry for that test does not
  cover it. `beforeEach`, `afterEach` and test fixtures are part of the test and stay covered,
  except where Playwright does not say what failed ([Limits](#limits));
- the run was interrupted or hit the global timeout;
- `failOnFlakyTests` is on and a flaky test is not quarantined;
- `unawaited: 'error'` fails the run.

For the infrastructure and shared-hook rules one attempt is enough, whatever the test's other
attempts did, and when they are the only thing keeping the run red, stderr names each test
and why. So a test that crashes its own worker cannot be excused: use `test.skip` until it is
fixed.
Quarantined failures still count toward `maxFailures`. `quarantine: { gate: false }` keeps Playwright's exit
code and still splits the totals, for teams that gate on `summary.json` themselves.

**The CLI** is the `playnium` bin of this package, so run it with your package manager:
`pnpm exec playnium`, `yarn playnium` or `npx --no-install playnium`. A bare
`npx playnium` in a project without `@playnium/reporter` would download whatever npm package
is named `playnium` and run it.

```
playnium quarantine add <test id> --reason <text> [--owner <name>] [--force]
playnium quarantine remove <test id>
playnium quarantine list [--suggested]
  --dir <path>      folder of playwright.config (default: current folder)
  --file <path>     quarantine file, in a .playnium folder (default: <dir>/.playnium/quarantine.json)
  --history <path>  run history (default: <dir>/.playnium/history.jsonl)
  --window <n>      runs scored for suggestions, as the reporter's `window` (default: 20)
```

Exit codes: 0 done, 1 refused (typo guard, already quarantined, not quarantined, not a test
id, a file outside a `.playnium` folder, a malformed file), 2 wrong usage. The typo guard
reads your local history: an id only CI has run is not in it, so point `--history` at a copy
of CI's history (restored from its cache) rather than reaching for `--force`. `add` prints
an add command only for an id that is safe to paste in double quotes: letters, marks and
digits of any script, currency signs other than `$`, spaces and `._:/@,+=#()[]{}<>|&;*?~^'›-`.
Any other character (`$`, a backtick, `\`, `!`, `%`, straight or curly quotes, which
PowerShell reads as double quotes) means you quote the id yourself. The file is written sorted, with a fixed field order, through a temp
file and a rename; a file that is not valid is refused, never overwritten. The CLI reads and
writes only those two files: no shell, no network.

## Options

| option | default | meaning |
|---|---|---|
| `historyFile` | `.playnium/history.jsonl` | run history, one line per run |
| `history` | `{ maxRuns: 200, maxBytes: 50_000_000 }` | caps on the history file, see [History size](#history-size); `0` means no cap |
| `outputDir` | `playnium-report` | where `index.html` and `summary.json` go |
| `window` | `20` | runs analyzed for scores and clusters |
| `stdout` | `true` | one-line summary at the end |
| `redact` | `{ builtins: true }` | scrub secrets and personal data from error text, see below |
| `unawaited` | `'warn'` | assertions nobody awaited: `'warn'` lists them, `'error'` also fails the run, `'off'` ignores them |
| `quarantine` | `{ file: '.playnium/quarantine.json', gate: true }` | known-flaky tests, see [Quarantine](#quarantine); `gate: false` keeps Playwright's exit code. Keep `file` in a `.playnium` folder: the CLI writes nowhere else |

`summary.json` is for CI: `{ run, decision, totals, flakyInHistory, infra, clusters, unawaited, quarantine }`.

`clusters: [{ clusterId, head, locator, count }]` lists this run's failure clusters, largest
first. `head` is the first line of one of the errors, `count` the failures. `locator` is the element
the error is about, normalized and clipped as the HTML report shows it, or `null` when the error
names none. `clusterId` (`v1-` and 12 hex digits) tells apart clusters with the same `head`, and is
the same in every run whose error and locator are the same once normalized, whatever the test
order: compare ids to see which failures are new. Ids change:

- when the grouping rules or the built-in redaction rules do, in a release that also raises the
  prefix (`v2-…`). Do not compare ids with different prefixes;
- with a value the rules keep, such as a number under three digits (`7 items left`);
- for an error whose text or locator changes, with your code or a Playwright upgrade, and for
  one that a changed `redact` option treats differently.

`decision: { inputStatus, effectiveStatus, reasons }` is what the run came to. The HTML report and
the job summary show the same decision in words, above the counts; stdout does when the run did
not simply pass. `inputStatus` is Playwright's status (`passed`, `failed`, `timedout`,
`interrupted`), `effectiveStatus` the one after quarantine and `unawaited: 'error'`. `reasons` lists
what made it so, always in this order:

| reason | meaning |
|---|---|
| `unexpected_failure` | a test failed, and quarantine does not cover it |
| `flaky_policy` | a flaky test, with `failOnFlakyTests` |
| `infrastructure_failure` | a test failed only because the environment did (`infra` counts these), or a quarantined test had such an attempt, see [Quarantine](#quarantine) |
| `hook_failure` | a hook other tests share failed, usually next to `unexpected_failure` for the same test |
| `global_error` | an error outside any test: global setup, the web server, no tests found. Playwright's own notice that it stopped early (max failures, global timeout) arrives this way too |
| `incomplete_run` | tests did not run: the rest of a serial group, after a failed `beforeAll`, after max failures or a global timeout |
| `interrupted`, `timed_out` | the whole run was stopped |
| `unawaited_assertion` | assertions nobody awaited, with `unawaited: 'error'` |
| `quarantine_applied` | the only one on a passed run: every failure is a quarantined test |

Quarantined failures in a run that fails for another reason are not listed; they are in
`quarantine.failed`. Only the first infrastructure or shared-hook failure of a test counts. A
failed run with no reason failed for something the reporter was not told: Playwright 1.50, for
one, does not tell reporters that `failOnFlakyTests` is on. Allow for new codes.

**Gate CI on the exit code of the test command,** not on this file: a reporter listed after
Playnium can still fail the run. The exception is `playwright merge-reports`, which exits 0 even
when the merged run failed: there, gate on the shard jobs, or on `decision.effectiveStatus` in
the merged `summary.json`. Only the second covers `unawaited: 'error'` when the shards run just
the `blob` reporter, and not on Playwright 1.50, whose merged reports did not show the
assertion in our check.

`totals.failed` leaves out quarantined tests; `totals.quarantined` counts those that failed. `infra` is
the number of infrastructure failures in this run; they are also counted in `totals.failed`
(`totals.quarantined` for a quarantined test).

## Redaction

Error messages can carry tokens, emails and URLs with keys. The first line of each error
and the locator it names (see Failure clusters) are written to `history.jsonl`,
`summary.json` and the HTML report. Before storing either, the reporter replaces anything
matching the rules below with `[redacted:<kind>]`. A locator is test code, so it can carry text a pattern does
not catch, such as a person's name in `getByText('Jane Doe')`: add a pattern for it.
Failures that differ only in a redacted value still fall into one cluster.

On by default:

| kind | what it matches | example |
|---|---|---|
| `jwt` | three base64url segments where the first two start with `eyJ` | `eyJhbGci….eyJzdWIi….c2ln…` |
| `bearer`, `basic` | `Bearer <value>` / `Basic <value>` (space or `%20`) where the value has a digit, mixed case, or is 20+ characters with punctuation | `Bearer abc123DEF456ghi789` |
| `aws-key` | AWS access key ids (`AKIA`, `ASIA`, … plus 16 characters) | `AKIAIOSFODNN7EXAMPLE` |
| `query` | the value in any `name=value` pair (query string, fragment, form body) whose name ends in `token`, `key`, `secret`, `password`, `passwd`, `pwd`, `pass`, `signature`, `auth`, `authorization`, `session_id`/`sessionid` or `sessid`, or is `sig`, `code`, `otp`, `pin`, `sid` or `session` | `?access_token=…`, `#id_token=…`, `password=…` |
| `credentials` | the userinfo part of a URL, with or without a password | `postgres://admin:hunter2@db/app`, `https://token@host/` |
| `email` | email addresses with a dotted domain, also with `%40` for `@` | `jane@example.com` |

Terminal colour codes are removed from the stored line first, so a value Playwright prints
in colour is matched like any other.

Add your own patterns; they run after the builtins and produce `[redacted:custom]`:

```ts
['@playnium/reporter', { redact: { patterns: [/ORD-\d+/, /tenant-[a-z]+/i] } }]
```

`redact: { builtins: false }` switches the builtin rules off (custom patterns still apply).

The same rules run on Playnium markdown attachments shown inline in the report, on the whole
text at once (a token on the line after `Bearer` is still caught). Those can be 64 KB where
an error line is at most 4,000 characters, so keep your own patterns linear. Linked
attachments (traces, screenshots, other files) are not read, so not redacted: they are
Playwright's files, next to the report.

**Redaction is best-effort.** It matches known shapes, so check `summary.json` before you
share it. What it does not do:

- It does not recognise secrets with no recognisable shape: an AWS secret access key, a
  session id in a URL path, an opaque API key outside a query string or `Bearer` header.
- It covers error text only. Test titles, file paths, project names and the git branch
  are stored as they are.
- It does not rewrite history. Lines already in `history.jsonl` keep what they contain;
  delete the file if earlier runs may have stored secrets.
- It does not recognise other header or JSON forms: `X-API-Key: …`, `Cookie: session=…`
  with a non-matching name, `"password":"…"`, vendor tokens such as `ghp_…` or `xoxb-…`.
  Add a custom pattern for the ones your app uses.
- It can over-redact: `logo@2x.example.png` looks like an email, `?monkey=1` ends in `key`,
  and any `key=value` text in a message is treated like a query parameter.
- An error outside any test (web server, global setup) goes through the same rules, and its first
  line is written to the HTML report and the job summary, not to history or `summary.json`.
- Only the first 4,000 characters of an error's first line, and of the locator line, are
  considered; a longer line ends in `[truncated]`.

## History size

History is only ever appended to, with one exception: past its caps, the reporter drops the
oldest runs. By default that is more than 200 runs or more than 50 MB (about 34 runs of a
5,000-test suite with typical test names, 1.5 MB per run as measured by `pnpm bench`; long
titles and ids make runs larger, so fewer fit); set them with `history: { maxRuns, maxBytes }`, and `0` turns a cap off.

- **When:** at the end of a run, after the run is written and before the report reads the
  history, so the report already sees the capped file.
- **How much:** the newest runs that fit in 90% of both caps, so the file is not rewritten
  on every run once it is full: about once every 20 runs at `maxRuns: 200`.
- **Never fewer than the report reads:** `window` runs (10 or more, for quarantine), counted
  as lines. If those alone are over `maxBytes`, they are kept: the log says so when older
  runs were dropped, and when there is nothing older the file stays over the cap, silently.
  Never fewer than one run.
- **Byte for byte:** the kept lines are copied as they are, lines from a newer reporter
  included. Nothing is parsed or re-serialized.
- **Atomic:** the kept lines go to `history.jsonl.<pid>.tmp` in the same folder, are flushed
  to disk, and the temp file is then renamed over the history. A killed or crashed process
  leaves the old file or the new one, never a mix; one killed before the rename can leave that
  `.tmp` file behind, which is safe to delete. The rename makes a new file: if
  `history.jsonl` was a symlink, it becomes a regular file, and it gets default permissions.
- **Said once, on stderr,** whatever `stdout` is:

  ```
  [playnium] history pruned: 211 → 180 runs, 52.4 → 44.6 MB (history.maxRuns 200, history.maxBytes 50000000)
  ```

  If pruning fails (a locked file, a full disk), it says so and the history stays as it was;
  the run's result does not change.

Keep `maxRuns` well above `window`: with `maxRuns` at or below the runs the report reads,
every run rewrites the file (the reporter warns at start). A history that only one process writes at a time is assumed: a
run appending while another prunes can lose that one line. Every CI recipe below has one
writer per cache key.

Reading is cheap at any size: the reporter reads the history from its end and stops at the
runs it needs (`read(20)` on a 50 MB file: 20–57 ms).

## History in CI

The flake score compares runs, so it needs the history of earlier runs. A fresh CI runner
has none: without a cache the reporter remembers one run, and nothing can look flaky. Each
run prints how much history it used:

```
[playnium] 12 runs in history
```

`1 run in history` on every CI run means the cache is not being restored. Once the file
holds more runs than `window` (default 20), the line reads `20+ runs in history (the last 20
analyzed)`. Every recipe below does the same thing:

1. Restore the newest saved history for this branch, else the default branch's.
2. Run the tests.
3. Save it under a new key, also when the tests failed.

Put the history path next to your Playwright config (`.playnium/history.jsonl` by default).
A cache is a convenience store, not a database: entries are evicted (GitHub drops one unused
for 7 days), and then history starts again from one run.

**GitHub Actions** (this repository's own `ci.yml` does exactly this). Cache entries are
immutable, hence a new key per run. Pin both actions to a commit SHA:

```yaml
- uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
  with:
    path: .playnium/history.jsonl
    key: playnium-history-${{ github.head_ref || github.ref_name }}-${{ github.run_id }}-${{ github.run_attempt }}
    restore-keys: |
      playnium-history-${{ github.head_ref || github.ref_name }}-
      playnium-history-${{ github.event.repository.default_branch }}-
- run: npx playwright test
- uses: actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
  if: ${{ !cancelled() && hashFiles('.playnium/history.jsonl') != '' }}
  with:
    path: .playnium/history.jsonl
    key: playnium-history-${{ github.head_ref || github.ref_name }}-${{ github.run_id }}-${{ github.run_attempt }}
```

GitHub scopes caches by branch: a pull request restores the default branch's history but
saves only into its own scope, so a branch never writes into the default branch's history.
If one workflow runs this in two jobs (a matrix, say), add the job name to the key: two
saves under one key do not both land.

**GitLab CI**: a cache keyed per branch, with the default branch as the fallback.
`when: always` saves it after a failed job too:

```yaml
e2e:
  script: npx playwright test
  cache:
    key: playnium-history-$CI_COMMIT_REF_SLUG
    fallback_keys: [playnium-history-main]
    paths: [.playnium/history.jsonl]
    when: always
```

GitLab caches can be overwritten, so one key per branch is enough. Write your default
branch's slug in `fallback_keys` (`main` here): the key is a slug, and GitLab has no slug
variable for the default branch. With GitLab's default "Use separate caches for protected
branches", the fallback only works between branches of the same kind: an unprotected
branch cannot read a protected `main`'s cache, so it starts its own history. Runners that
do not share a cache backend keep separate histories.

**CircleCI**: restore by prefix, save under a new key. `when: always` covers failures:

```yaml
- restore_cache:
    keys:
      - playnium-history-{{ .Branch }}~
      - playnium-history-main~
- run: npx playwright test
- save_cache:
    key: playnium-history-{{ .Branch }}~{{ .BuildNum }}
    paths: [.playnium/history.jsonl]
    when: always
```

CircleCI matches a restore key as a prefix across all branches and takes the newest match.
The `~` ends the branch name (git does not allow `~` in one), so `feat~` never matches
`feat-2~…`. Replace `main` with your default branch.

The GitLab and CircleCI recipes follow those services' documentation; this repository runs
only the GitHub one.

A test has one id on Windows, macOS and Linux, so they can share a history. Lines that 0.2.0 or
older wrote on Windows, with `\` in the file part, are read as the same tests; the lines
themselves are not changed. An older reporter does not do this: to it, on Windows, new lines are
other tests.

Each history line carries `schema` (the line format, 1 today). A reporter reads its own
schema and the older one. It skips lines written by a newer `@playnium/reporter`, and says
how many it met, so a cache shared across a version change never misreads history.

## Sharded runs

A test runs on one shard only, so per-shard histories are sparse and their flake scores
wrong. Let Playwright merge the shards first: each shard writes a blob report, and
`playwright merge-reports` replays all of them into one `@playnium/reporter`, which then
writes one history line, one HTML report and one `summary.json` for the whole CI run.
There is no separate Playnium merge command.

Switch the shards to the blob reporter and keep Playnium for the merge step:

```ts
// playwright.config.ts
export default defineConfig({
  reporter: process.env.BLOB_REPORT ? [['blob']] : [['@playnium/reporter']],
});
```

**GitHub Actions**, with the history cache from above around the merge step:

```yaml
jobs:
  e2e:
    strategy:
      fail-fast: false
      matrix:
        shard: [1, 2, 3, 4]
    runs-on: ubuntu-latest
    steps:
      # checkout, setup-node, install, playwright install
      - run: npx playwright test --shard=${{ matrix.shard }}/${{ strategy.job-total }}
        env:
          BLOB_REPORT: '1'
      - uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2
        if: ${{ !cancelled() }}
        with:
          name: blob-report-${{ matrix.shard }}
          path: blob-report
          retention-days: 1

  report:
    needs: e2e
    if: ${{ !cancelled() }}
    runs-on: ubuntu-latest
    steps:
      # checkout, setup-node, install (no browsers needed)
      # actions/cache/restore for .playnium/history.jsonl, as in "History in CI"
      - uses: actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093 # v4.3.0
        with:
          path: all-blob-reports
          pattern: blob-report-*
          merge-multiple: true
      - run: npx playwright merge-reports --config playwright.config.ts ./all-blob-reports
        env:
          PLAYNIUM_RUN_ID: ${{ github.run_id }}-${{ hashFiles('all-blob-reports/**') }}
      # actions/cache/save for .playnium/history.jsonl, as in "History in CI"
```

- **Pass `--config`.** Without it Playwright gives reporters no config file, and the history
  lands next to the test directory instead of next to the config.
- **`PLAYNIUM_RUN_ID` makes the merge step safe to run again.** A run whose id is already in
  the history is not appended a second time. Its report is about that run all the same: the
  failed tests, clusters and quarantined failures are its own, and a line in the HTML report
  and the job summary says it is already in the history. Scores and trends come from the
  history, so they include any run recorded since. Deriving the id from the
  blobs means that re-running only the merge job counts nothing twice, while a re-run shard
  brings a new blob, a new id and a new history line. That line merges the other shards'
  unchanged blobs again, so their tests are counted a second time for that commit: the price
  of keeping what the re-run shard found. `${{ github.run_id }}` alone avoids that, but then
  a re-run shard's results are left out of the history, a pass after a failure included, and
  the reporter says on stderr that the results differ from the stored run. Without the
  variable every run gets a fresh id, as before. Control characters are removed, and the id
  is trimmed and cut at 200 characters; only a named run makes the reporter look for a
  duplicate.
- **Duration** is Playwright's for the merged run: from the first shard's start to the last
  shard's end. With shards that start together, that is the slowest shard.
- **One blob per shard, as written.** A shard's blob is `report-<n>.zip` and its artifact
  `blob-report-<n>`, so a re-run shard job's blob takes the first try's place (or its upload
  is refused as a duplicate, depending on the upload action's settings): it is never merged
  next to it.
- **The same test in two blobs** happens only when blobs get distinct names (the blob
  reporter's `fileName`, distinct artifact names). It is one record, with the attempts in time
  order. The latest run decides the outcome, except that a pass after an earlier failure is
  **flaky**, as a retry-to-pass is. Playwright replays blobs by shard number and file name,
  not by time; the reporter orders by each result's start time.

The reporter's own end-to-end test runs the same steps (three blob shards merged with
`merge-reports`, twice, and two blobs of one test). GitHub's side of it (artifact names,
re-runs, `hashFiles`) is not run in this repository's CI.

## GitHub Actions job summary

On GitHub Actions the reporter also writes a short summary to the run page (the file in
`$GITHUB_STEP_SUMMARY`, which Actions sets for every step): whether the run passed and why not, its totals, the
first error outside any test (web server, global setup), the five
largest failure clusters with their locator, the five flakiest tests with their trend, and
a link to the full report when you set `PLAYNIUM_REPORT_URL`. Nothing to switch on. A
summary that cannot be written is one warning; the run's result does not change. To leave
it out, clear the variable for the command: `GITHUB_STEP_SUMMARY= npx playwright test`
(Actions does not let a step's `env:` override it).

The report itself is a file, so link to where your workflow keeps it. With
`actions/upload-artifact`, the run page lists the artifact:

```yaml
- run: npx playwright test
  env:
    PLAYNIUM_REPORT_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
```

Error text and test titles are escaped and clipped, and the block stays within 2 KB: rows
are left out (flaky tests first), then texts are shortened, until it fits, and each heading
says how many rows were left out. The error text is the redacted headline; titles cannot become links or
@mentions. Only `http://` and
`https://` URLs become a link. Each Playwright run in a step adds its own block, so a step
that runs Playwright twice shows two.

What it writes, verbatim, for this repository's eval suite (71 tests, with one flaky test
left in the local history from an earlier run); GitHub renders it as markdown on the run
page:

```markdown
### Playnium

**71 passed · 0 failed · 0 flaky · 0 skipped** · 1 flaky in history

`batch/M4-S05-M-C` @ `6d5ae589` · 20+ runs in history (the last 20 analyzed)

No failures.

#### Flaky tests, last 20 runs (1)

| score | test | trend |
|---:|---|---|
| 9% | auth: a second expiry in the same test fails it with a clea… <sub>tests/playnium.spec.ts · playnium</sub> | `✗✓~✓✓✓✓✓✓✓✓` |

[Full Playnium report](<https://github.com/QATonic/playnium/actions/runs/49096672059>)
```

## Limits

- **Quarantine does not skip execution, only gating.** A quarantined test runs, takes its
  time, and can still break things it shares (data, a server); `test.skip` is the tool for
  that. A renamed test no longer matches its entry: the report lists the old id as not in
  recent history, and the new one fails the run until it is quarantined again. An entry
  quarantines the test in one project only; a test flaky on two browsers needs two entries.
  A malformed `quarantine.json` quarantines nothing (said once on stderr), so the run gates
  as if there were no file.
  - **List `@playnium/reporter` first** in `reporter: [...]`. Reporters before it have
    already printed the failed status when quarantine changes it, and if one of them fails
    the run for its own reason, Playnium cannot tell that from a test failure and passes it.
    A reporter after it can still fail the run.
  - **Sharded runs:** shards that run only the `blob` reporter exit with Playwright's code,
    and `merge-reports` exits 0 whatever the merged run did, so the gate does not apply there.
    Add `@playnium/reporter` to each shard's reporters for the gate, or gate on
    `decision.effectiveStatus` in the merged `summary.json`.
  - **A hook with a title of its own counts as shared.** Playwright shows a reporter only the
    title, so `afterEach('close the cart', …)` cannot be told from `afterAll` and its failure
    keeps the run red. Leave the title off a hook whose failure an entry should cover.
    So do a `test.skip(callback)` on a group whose callback throws, and a boxed fixture
    (`{ box: true }`), which Playwright reports without a name.
  - **Not recognized, so an entry still covers it:** a launch error your code catches and rethrows
    with its own message, or that an outer `toPass` hides; and an unhandled rejection while a
    worker fixture is torn down, which reaches a reporter looking like an error in the test body.
  - A worker fixture that fails in *setup* looks like a test fixture, so an entry covers it. Every
    test that uses that fixture fails too, and must be quarantined itself for the run to pass.
  - The CLI takes no lock: two edits at the same moment can lose one. The file is meant to
    change through reviewed commits, one at a time.

- **Assertions nobody awaited: only passed attempts, only ones still running at the end.**
  - An unawaited locator or page assertion (`toBeVisible`, `toHaveTitle`) is not listed:
    Playwright already fails that test when its page closes ("session closed"), at the right
    line. One that finished before the test ended is not listed either.
  - Failed, timed-out and interrupted attempts are not read: Playwright can leave an awaited
    assertion running there (a throw before the `await`, an outer `toPass` cut off, a
    crashed worker).
  - **False positive:** `await Promise.race([...])` or `Promise.any` over assertions leaves the
    losers running in a passing test; they are listed, and `'error'` fails the run.
  - The reporter cannot fail one test, only the run, and it lists, it does not attach to the
    test. Reporters listed before it in `reporter: [...]` have already printed "passed" when
    `'error'` changes the run's status; list `@playnium/reporter` first if that matters. An
    interrupted or failed run keeps its own status.
- **History in CI needs your cache** ([recipes](#history-in-ci)). Two jobs that run at the
  same time on one branch both restore the same history, and the later save wins, so the
  other job's run is missing from the next restore.
- Sharded CI runs produce one history line per shard unless you merge them with
  `playwright merge-reports` ([Sharded runs](#sharded-runs)).
- **Flips need git.** Without a known commit and a clean working tree on both runs, a flip
  never counts; only retries-to-pass do (the report says so for the run). That covers a
  laptop with uncommitted changes, a machine without `git`, and a CI container job where git
  refuses the workspace as "dubious ownership" (add it with
  `git config --global --add safe.directory "$GITHUB_WORKSPACE"`). `git` runs in the
  directory of your Playwright config.
- **A flip compares a test with the previous run it took part in** (skipped and infra runs
  aside). If that run built another commit, the flip is not counted, even if an older run
  built the same commit.
- A retry-to-pass counts once; the green runs on either side of it are not flips. A run whose
  `--repeat-each` repetitions mix passes and fails is read the same way: one flaky event that
  ends green, on a dirty tree too.
- **Infra classification is by message.** Only the listed launch, remote-browser connect,
  executable, `webServer` and worker-crash messages count; anything else (a dead app server,
  `ERR_CONNECTION_REFUSED`) is a normal failure. A test is infra only when every failing
  attempt was. A test that crashes its own worker (`process.exit`, out of memory) reads as
  infra every time and drops out of scores and clusters.
- **A `webServer` that never starts** means Playwright runs no tests: that run has no test
  records and `infra` is 0. The report and the job summary say that no test ran and show the
  error, and the run has no pass rate (below). Infra failures that do reach a test
  count in `totals.failed` and in the pass-rate chart.
- **A run with no test result has no pass rate:** "n/a" and a gap in the chart, and `null` in the
  `passRates` that `summary()` returns. That is also a run whose every test was skipped, which
  Playwright still passes, one stopped while its first test was running, and runs already in
  your history. `summary.json` has no field for the
  error: `reasons` contains `global_error`.
- **A retry-to-pass caused by infrastructure still counts as flaky.** Only an unexpected
  final outcome is set aside as infra.
- **Attachment links point into `test-results/`,** which Playwright empties at the start of
  the next run: an old report's links break after that. Copy both folders to keep them. A file
  on another drive than the report (Windows) is listed without a link, and an in-memory
  attachment (`testInfo.attach(name, { body })`) is shown inline only if it is Playnium
  markdown within the limits; otherwise it is listed by name, without a link.
- Attachments are listed for failed tests only, not for flaky ones or infrastructure failures.
- Scores need at least two runs of history before anything is flagged flaky.
- Two long locators that differ only in the middle are one cluster, with one `clusterId`: past 160
  characters, only the first 60 and the last 99 of the normalized locator count.
- Error normalization is heuristic. If two different failures cluster together, add
  a rule in `src/signature.ts` with a unit test.
