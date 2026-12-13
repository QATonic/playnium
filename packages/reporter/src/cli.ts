#!/usr/bin/env node
/**
 * `playnium` CLI (M4-S02): edits `.playnium/quarantine.json`, the list of known-flaky tests the
 * reporter keeps out of the pass/fail gate. A human runs it and commits the diff; the reporter
 * never writes the file. Node built-ins only, no shell, no network: it reads history and reads
 * and writes the quarantine file, both under `.playnium/` (security rules 4 and 5).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { flakeScores } from './analyze.js';
import { HistoryStore } from './store.js';
import { parseQuarantine, quarantineReport, RELEASE_AFTER_RUNS, serializeQuarantine, SUGGEST_MIN_RUNS, SUGGEST_MIN_SCORE, type QuarantineEntry } from './quarantine.js';

const USAGE = `Usage:
  playnium quarantine add <test id> --reason <text> [--owner <name>] [--force]
  playnium quarantine remove <test id>
  playnium quarantine list [--suggested]

Options (every command):
  --dir <path>      the folder of playwright.config (default: the current folder)
  --file <path>     the quarantine file (default: <dir>/.playnium/quarantine.json)
  --history <path>  the run history (default: <dir>/.playnium/history.jsonl)

A test id is the one in the Playnium report and history: project::file::title › path.
Quarantined tests still run; their failures stop failing the run. Commit the file's diff.`;

class UsageError extends Error {}
class Refused extends Error {}

// Scores over the same default window the reporter uses.
const WINDOW = 20;

function main(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        reason: { type: 'string' }, owner: { type: 'string' }, force: { type: 'boolean' }, suggested: { type: 'boolean' },
        dir: { type: 'string' }, file: { type: 'string' }, history: { type: 'string' }, help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) { console.log(USAGE); return 0; }
  const [group, command, id, ...rest] = positionals;
  if (group !== 'quarantine') throw new UsageError(group ? `unknown command "${group}"` : 'no command');
  const dir = resolve(values.dir ?? '.');
  const file = resolve(dir, values.file ?? join('.playnium', 'quarantine.json'));
  const historyFile = resolve(dir, values.history ?? join('.playnium', 'history.jsonl'));
  const shown = (path: string) => relative(process.cwd(), path) || path;

  switch (command) {
    case 'add': {
      if (!id || rest.length) throw new UsageError('add takes one test id');
      const reason = values.reason?.trim();
      if (!reason) throw new UsageError('add needs --reason: why it is quarantined (a ticket, a cause)');
      const entries = readEntries(file);
      if (entries.has(id)) throw new Refused(`"${id}" is already quarantined (since ${entries.get(id)!.since}); remove it first to change it`);
      if (!values.force) {
        const known = new Set(new HistoryStore(historyFile).read(0).flatMap((r) => r.tests.map((t) => t.id)));
        if (!known.has(id)) {
          const near = nearest(id, known);
          throw new Refused(`"${id}" is not in ${shown(historyFile)} (${known.size} test ids in it): a typo, or a test that has not run yet.`
            + (near.length ? `\nDid you mean:\n${near.map((n) => `  ${n}`).join('\n')}` : '')
            + '\nUse --force to add it anyway.');
        }
      }
      const owner = values.owner?.trim();
      entries.set(id, { since: new Date().toISOString(), reason, ...(owner ? { owner } : {}) });
      write(file, entries);
      console.log(`[playnium] quarantined ${id} (${shown(file)}): commit the change`);
      return 0;
    }
    case 'remove': {
      if (!id || rest.length) throw new UsageError('remove takes one test id');
      const entries = readEntries(file);
      if (!entries.delete(id)) throw new Refused(`"${id}" is not quarantined in ${shown(file)}`);
      write(file, entries);
      console.log(`[playnium] released ${id} (${shown(file)}): commit the change`);
      return 0;
    }
    case 'list': {
      if (id) throw new UsageError('list takes no test id');
      const entries = readEntries(file);
      const runs = new HistoryStore(historyFile).read(Math.max(WINDOW, RELEASE_AFTER_RUNS));
      const report = quarantineReport(runs, entries, flakeScores(runs.slice(-WINDOW), WINDOW));
      const seen = new Map(report.entries.map((e) => [e.id, e]));
      if (entries.size === 0) console.log(`No tests are quarantined (${shown(file)}).`);
      else {
        console.log(`${entries.size} quarantined (${shown(file)}):`);
        for (const [qid, e] of entries) {
          const r = seen.get(qid);
          const facts = [`since ${e.since.slice(0, 10)}`, e.owner ? `owner ${e.owner}` : '', r ? `last ${RELEASE_AFTER_RUNS}: ${r.trend || '-'}` : 'not in recent history', r?.ready ? 'ready to release' : ''].filter(Boolean);
          console.log(`  ${qid}\n    ${facts.join(' · ')}\n    reason: ${e.reason}`);
        }
      }
      if (values.suggested) {
        console.log('');
        if (report.suggested.length === 0) console.log(`No tests suggested (flake score at least ${Math.round(SUGGEST_MIN_SCORE * 100)}% over at least ${SUGGEST_MIN_RUNS} runs, in ${runs.length} run${runs.length === 1 ? '' : 's'} of history).`);
        else {
          console.log(`Suggested for quarantine (flake score at least ${Math.round(SUGGEST_MIN_SCORE * 100)}% over at least ${SUGGEST_MIN_RUNS} runs):`);
          for (const s of report.suggested) {
            console.log(`  ${Math.round(s.score * 100)}%  ${s.id}  ${s.trend}\n    pnpm exec playnium quarantine add ${JSON.stringify(s.id)} --reason "…"`);
          }
        }
      }
      return 0;
    }
    default:
      throw new UsageError(command ? `unknown quarantine command "${command}"` : 'quarantine needs add, remove or list');
  }
}

// A malformed file is refused, never overwritten: someone's hand edit is in it.
function readEntries(file: string): Map<string, QuarantineEntry> {
  if (!existsSync(file)) return new Map();
  const { entries, error } = parseQuarantine(readFileSync(file, 'utf8'));
  if (error) throw new Refused(`${file}: ${error}. Fix it by hand first; it was not changed.`);
  return entries;
}

// Through a temp file next to it, then a rename: an interrupted write never leaves half a file.
function write(file: string, entries: Map<string, QuarantineEntry>) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, serializeQuarantine(entries), 'utf8');
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Ids sharing the longest start with the typed one: a typo is usually near the end (the title).
function nearest(id: string, known: Set<string>): string[] {
  const common = (a: string) => { let i = 0; while (i < a.length && i < id.length && a[i] === id[i]) i++; return i; };
  return [...known].map((k) => ({ k, n: common(k) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.k.localeCompare(b.k)).slice(0, 5).map((x) => x.k);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) { console.error(`playnium: ${e.message}\n\n${USAGE}`); process.exitCode = 2; }
  else if (e instanceof Refused) { console.error(`playnium: ${e.message}`); process.exitCode = 1; }
  else { console.error(`playnium: ${(e as Error).message}`); process.exitCode = 1; }
}
