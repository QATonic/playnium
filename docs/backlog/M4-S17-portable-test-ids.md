---
id: M4-S17
title: One test id on Windows, macOS and Linux
module: 4
epic: history
status: in-progress
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Found on 2026-12-28 while checking the published 0.2.0; 0.1.0 has it too. A test id is
`project::file::title`, and `onTestEnd` takes `file` straight from `path.relative`, so on
Windows it reads `p::tests\a.spec.mjs::launch` and elsewhere `p::tests/a.spec.mjs::launch`.
The path starts at the config file's folder, so this is every test whose file is not right
next to the config. Reproduced on Windows with 0.2.0:

- An entry with `/` in `.playnium/quarantine.json` matches nothing: exit 1, "1 not in recent
  history". The reverse, an entry added on a Windows laptop read by Linux CI, follows from the
  code and was not run. It fails safe (a red run, never a hidden failure), but the quarantine
  does not work, and one committed file cannot serve both systems.
- `flakeScores` over one test recorded on both systems gives two tests with one run each, so
  a shared history never adds up.

From the code: `shellArg` refuses a backslash, so on Windows the report and
`quarantine list --suggested` never print the ready-made `add` command for such a test.

`summary.json` and the report already turn `\` into `/` for unawaited assertions and
attachment paths. The id and `file` were missed.

## Scope

- New records write `id` and `file` with `/` (see Notes for why every backslash is replaced).
- Old Windows ids, in history lines and in `quarantine.json`, as decided below.
- Only the file part of an id is ever changed. A backslash in a title or a project name stays.
- Every place that compares ids gets the same form: flake scores, quarantine, the CLI's typo
  guard, `remove`, and the replay comparison (M4-S15).

## Decision needed (ids are in `history.jsonl`, `quarantine.json` and the CLI: human)

- **A. Write `/`, and read old Windows ids as `/` too (recommended).** Windows suites keep
  their history, scores and quarantine entries. The history file is not rewritten; the CLI
  writes the `/` form the next time it saves `quarantine.json`. Cost: a file part with a
  backslash is read as a Windows path, so a Linux file with a backslash in its name would no
  longer match its own old lines. Very rare.
- **B. Write `/`, do not read the old form.** Smallest change, but on Windows every test
  starts a new history and existing quarantine entries stop working until they are re-added.
- **C. Keep writing the platform's form and compare in one form.** No data changes, but two
  spellings stay in the files for good, and other tools that read them must know.

## Acceptance criteria

- [ ] A test file under `tests\` is recorded with `id` and `file` using `/` (unit test that does not depend on the machine's separator). Red on 0.2.0 on Windows
- [ ] One `quarantine.json` entry with `/` excuses the same test on Windows and on Linux
- [ ] Under A: a history line and a `quarantine.json` entry in the old Windows form still count for the same test: one flake score, one trend, still quarantined; `quarantine remove` accepts either form
- [ ] Under A: a `quarantine.json` that holds both forms of one test is read as one entry, with a rule for which wins that a test pins
- [ ] A backslash in a title, and one in a project name, are unchanged
- [ ] The report prints the `quarantine add` command for a suggested test in a folder, on Windows
- [ ] `pnpm bench --check --only P-2,P-4` stays within budget
- [ ] README documents the id form and what happens to old Windows ids; CHANGELOG entry
- [ ] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Differences in letter case between file systems.
- Ids that change because a file moved or a test was renamed.

## Notes

- **Decision (2026-12-28, human): A.** Write `/`, and read old Windows ids as `/` too.
- Until this ships there is no single form that works on both systems. Use the form of the
  system that gates (Linux CI: `/`), added with `--force` from Windows; the test then stays
  unquarantined in local Windows runs.
- **Every backslash in the file part is replaced, not only the platform's separator** (the first
  draft of the scope). A stored id does not say which system wrote it, so a Linux file with a
  backslash in its name would be written one way and read back another: it would lose its
  history and could not be quarantined. Replacing always keeps both. The cost is smaller than
  the one option A names: only two files called `a\b.ts` and `a/b.ts` would share an id.
- History lines: the record's own `project` and `file` say what the file part is. Entries and CLI
  arguments have only the id: with exactly three parts the second is the file; when a name
  contains `::`, it is the first part after the project that ends like a script file. If none
  does, the id is left alone, and the entry is reported as not in recent history.
- CI runs on Linux only, so the unit tests must exercise the Windows separator by themselves.
