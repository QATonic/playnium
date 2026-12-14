import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// M4-S02: `playnium quarantine add|remove|list` edits .playnium/quarantine.json. Run from source
// through tsx, as a user runs the built bin: a separate process with its own argv and exit code.
const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');
const cli = join(pkg, 'src', 'cli.ts');

const FLAKY = 'chromium::checkout.spec.ts::checkout › applies coupon';
const STEADY = 'chromium::checkout.spec.ts::checkout › shows total';

function workspace(): string {
  const dir = mkdtempSync(join(here, '.tmp-cli-'));
  mkdirSync(join(dir, '.playnium'));
  // Five runs where FLAKY flips every run on one clean commit: score 0.8, suggested.
  const lines = Array.from({ length: 5 }, (_, i) => JSON.stringify({
    schema: 1, runId: `r${i}`, startedAt: `2026-12-0${i + 1}T00:00:00.000Z`, durationMs: 1, git: { sha: 'abc', dirty: false },
    totals: { passed: 1, failed: 0, flaky: 0, skipped: 0 },
    tests: [
      { id: FLAKY, title: 'applies coupon', file: 'checkout.spec.ts', project: 'chromium', outcome: i % 2 ? 'unexpected' : 'expected', attempts: [i % 2 ? 'failed' : 'passed'], durationMs: 1, errorSignature: i % 2 ? 'boom' : null, errorHead: i % 2 ? 'boom' : null },
      { id: STEADY, title: 'shows total', file: 'checkout.spec.ts', project: 'chromium', outcome: 'expected', attempts: ['passed'], durationMs: 1, errorSignature: null, errorHead: null },
    ],
  }));
  writeFileSync(join(dir, '.playnium', 'history.jsonl'), lines.join('\n') + '\n');
  return dir;
}

function playnium(dir: string, ...args: string[]) {
  const res = spawnSync(process.execPath, ['--import', 'tsx', cli, ...args, '--dir', dir], { cwd: pkg, encoding: 'utf8', timeout: 60_000 });
  return { code: res.status, out: res.stdout, err: res.stderr };
}
const file = (dir: string) => join(dir, '.playnium', 'quarantine.json');
const entries = (dir: string) => JSON.parse(readFileSync(file(dir), 'utf8')) as Record<string, { since: string; reason: string; owner?: string }>;

test('add: a test from history, with reason and owner; since is now', () => {
  const dir = workspace();
  try {
    const before = Date.now();
    const r = playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'coupon service flakes, PAY-9', '--owner', 'payments');
    assert.equal(r.code, 0, r.err);
    const e = entries(dir)[FLAKY]!;
    assert.equal(e.reason, 'coupon service flakes, PAY-9');
    assert.equal(e.owner, 'payments');
    assert.ok(Date.parse(e.since) >= before - 1000 && Date.parse(e.since) <= Date.now(), e.since);
    // Written as serializeQuarantine writes it: sorted, stable, trailing newline.
    assert.match(readFileSync(file(dir), 'utf8'), /^\{\n {2}".*\n\}\n$/s);
    // No temp file left behind.
    assert.deepEqual(readdir(dir), ['history.jsonl', 'quarantine.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add: refuses an id that is in no run of history (typo guard), suggests near ids; --force adds it', () => {
  const dir = workspace();
  try {
    const typo = 'chromium::checkout.spec.ts::checkout › applies cupon';
    const r = playnium(dir, 'quarantine', 'add', typo, '--reason', 'r');
    assert.equal(r.code, 1);
    assert.match(r.err, /not in .*history\.jsonl/);
    assert.match(r.err, /--force/);
    assert.ok(r.err.includes(FLAKY), `did-you-mean lists the near id:\n${r.err}`);
    assert.equal(existsSync(file(dir)), false, 'nothing written');

    const forced = playnium(dir, 'quarantine', 'add', typo, '--reason', 'r', '--force');
    assert.equal(forced.code, 0, forced.err);
    assert.deepEqual(Object.keys(entries(dir)), [typo]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add: refuses a second entry for the same id, and a missing or empty reason (usage, exit 2)', () => {
  const dir = workspace();
  try {
    assert.equal(playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'r').code, 0);
    const again = playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'other');
    assert.equal(again.code, 1);
    assert.match(again.err, /already quarantined/);
    assert.equal(entries(dir)[FLAKY]!.reason, 'r');
    assert.equal(playnium(dir, 'quarantine', 'add', STEADY).code, 2);
    assert.equal(playnium(dir, 'quarantine', 'add', STEADY, '--reason', ' ').code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('remove: drops the entry and keeps the others; an id not in the file is refused', () => {
  const dir = workspace();
  try {
    playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'r');
    playnium(dir, 'quarantine', 'add', STEADY, '--reason', 'r');
    assert.equal(playnium(dir, 'quarantine', 'remove', FLAKY).code, 0);
    assert.deepEqual(Object.keys(entries(dir)), [STEADY]);
    const missing = playnium(dir, 'quarantine', 'remove', FLAKY);
    assert.equal(missing.code, 1);
    assert.match(missing.err, /not quarantined/);
    assert.equal(playnium(dir, 'quarantine', 'remove', STEADY).code, 0);
    assert.equal(readFileSync(file(dir), 'utf8'), '{}\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('list: entries with since, owner and reason; --suggested adds flaky candidates with the add command', () => {
  const dir = workspace();
  try {
    assert.match(playnium(dir, 'quarantine', 'list').out, /No tests are quarantined/);
    const suggested = playnium(dir, 'quarantine', 'list', '--suggested');
    assert.equal(suggested.code, 0, suggested.err);
    assert.ok(suggested.out.includes(FLAKY), suggested.out);
    assert.ok(!suggested.out.includes(STEADY), suggested.out);
    assert.ok(suggested.out.includes(`playnium quarantine add "${FLAKY}" --reason`), suggested.out);

    playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'coupon flakes', '--owner', 'payments');
    const list = playnium(dir, 'quarantine', 'list');
    assert.equal(list.code, 0, list.err);
    for (const part of [FLAKY, 'coupon flakes', 'payments', new Date().toISOString().slice(0, 10)]) assert.ok(list.out.includes(part), `${part}\n${list.out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a malformed quarantine file is never overwritten', () => {
  const dir = workspace();
  try {
    writeFileSync(file(dir), '{ broken');
    const r = playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'r');
    assert.equal(r.code, 1);
    assert.match(r.err, /not valid JSON/);
    assert.equal(readFileSync(file(dir), 'utf8'), '{ broken');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('usage errors exit 2: no command, an unknown command, an unknown flag, add without an id', () => {
  const dir = workspace();
  try {
    for (const args of [[], ['nope'], ['quarantine', 'nope'], ['quarantine', 'list', '--bogus'], ['quarantine', 'add', '--reason', 'r']]) {
      const r = playnium(dir, ...args);
      assert.equal(r.code, 2, `${args.join(' ')}\n${r.out}${r.err}`);
      assert.match(r.err, /Usage/);
    }
    assert.equal(playnium(dir, '--help').code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writes only into a .playnium folder (security rule 4); --force still needs a test id', () => {
  const dir = workspace();
  try {
    const outside = playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'r', '--file', join(dir, 'quarantine.json'));
    assert.equal(outside.code, 1);
    assert.match(outside.err, /not in a \.playnium folder/);
    assert.equal(existsSync(join(dir, 'quarantine.json')), false);
    const other = playnium(dir, 'quarantine', 'add', FLAKY, '--reason', 'r', '--file', join(dir, 'sub', '.playnium', 'q.json'));
    assert.equal(other.code, 0, other.err);

    const notAnId = playnium(dir, 'quarantine', 'add', 'applies coupon', '--reason', 'r', '--force');
    assert.equal(notAnId.code, 1);
    assert.match(notAnId.err, /not a test id/);
    assert.equal(existsSync(file(dir)), false, 'nothing written that the reporter would reject');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the built bin (dist/cli.js, as pnpm exec runs it) answers --help', { skip: !existsSync(join(pkg, 'dist', 'cli.js')) && 'run pnpm build first' }, () => {
  const res = spawnSync(process.execPath, [join(pkg, 'dist', 'cli.js'), '--help'], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /playnium quarantine add/);
  assert.match(readFileSync(join(pkg, 'dist', 'cli.js'), 'utf8'), /^#!\/usr\/bin\/env node/);
});

function readdir(dir: string): string[] {
  return readdirSync(join(dir, '.playnium')).sort();
}
