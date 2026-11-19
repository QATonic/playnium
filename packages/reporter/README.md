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
`.playnium/history.jsonl` (append-only, commit it or cache it in CI to keep trends).

## What it computes

**Flake score** per test over the last `window` runs:
`(runs where the test retried-to-pass OR flipped outcome vs. the previous run) / runs seen`.
A test that fails every time is broken, not flaky — it scores 0 and shows in failures.

**Failure clusters**: failures in the latest run grouped by a normalized error
signature (first line, with durations, pixels, hex ids, long numbers, paths, element
counts, and attempt numbers stripped). Each cluster shows which tests hit it and how
many past runs contained it.

**Pass-rate trend**: last 20 runs, with retries-to-pass counted as passes (they are
flagged separately as flaky).

## Options

| option | default | meaning |
|---|---|---|
| `historyFile` | `.playnium/history.jsonl` | append-only run history |
| `outputDir` | `playnium-report` | where `index.html` and `summary.json` go |
| `window` | `20` | runs analyzed for scores and clusters |
| `stdout` | `true` | one-line summary at the end |
| `redact` | `{ builtins: true }` | scrub secrets and personal data from error text, see below |

`summary.json` is for CI: `{ run, totals, flakyInHistory, clusters }`.

## Redaction

Error messages can carry tokens, emails and URLs with keys, and the first line of each
error is written to `history.jsonl`, `summary.json` and the HTML report. Before storing
it, the reporter replaces anything matching the rules below with `[redacted:<kind>]`.
Failures that differ only in a redacted value still fall into one cluster.

On by default:

| kind | what it matches | example |
|---|---|---|
| `jwt` | three base64url segments where the first two start with `eyJ` | `eyJhbGci….eyJzdWIi….c2ln…` |
| `bearer`, `basic` | `Bearer <value>` / `Basic <value>` where the value has a digit, mixed case, or 20+ characters | `Bearer abc123DEF456ghi789` |
| `aws-key` | AWS access key ids (`AKIA`, `ASIA`, … plus 16 characters) | `AKIAIOSFODNN7EXAMPLE` |
| `query` | the value of a query parameter whose name ends in `token`, `key`, `secret`, `password`, `passwd`, `pwd`, `signature` or `auth`, or is `sig`, `code`, `sid` or `session` | `?access_token=…`, `&key=…` |
| `credentials` | `user:password@` in a URL | `postgres://admin:hunter2@db/app` |
| `email` | email addresses with a dotted domain | `jane@example.com` |

Add your own patterns; they run after the builtins and produce `[redacted:custom]`:

```ts
['@playnium/reporter', { redact: { patterns: [/ORD-\d+/, /tenant-[a-z]+/i] } }]
```

`redact: { builtins: false }` switches the builtin rules off (custom patterns still apply).

**Redaction is best-effort.** It matches known shapes, so check `summary.json` before you
share it. What it does not do:

- It does not recognise secrets with no recognisable shape: an AWS secret access key, a
  session id in a URL path, an opaque API key outside a query string or `Bearer` header.
- It covers error text only. Test titles, file paths, project names and the git branch
  are stored as they are.
- It does not rewrite history. Lines already in `history.jsonl` keep what they contain;
  delete the file if earlier runs may have stored secrets.
- It can over-redact: `logo@2x.example.png` looks like an email, `?monkey=1` ends in `key`.
- Only the first 4,000 characters of an error's first line are considered.

## Limits

- History is local to the machine that ran the tests. Sharded CI runs produce one
  history line per shard; merging across shards is on the roadmap (Module 4).
- Scores need at least two runs of history before anything is flagged flaky.
- Error normalization is heuristic. If two different failures cluster together, add
  a rule in `src/signature.ts` with a unit test.
