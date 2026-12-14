import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// M4-S07: pruning is the one rewrite of history, so it must be atomic. A child process prunes
// a real file while a test-only preload kills it mid-way (no fault flag ships in src). Whatever
// the moment of death, the history file is the old content or the new one, never a mix.

const here = dirname(fileURLToPath(import.meta.url));
const store = pathToFileURL(join(here, '..', 'src', 'store.ts')).href;

const run = (id: string) => JSON.stringify({ schema: 1, runId: id, startedAt: '2026-12-14T00:00:00.000Z', durationMs: 1, totals: {}, tests: [], pad: 'x'.repeat(8000) });
const OLD = Array.from({ length: 400 }, (_, i) => run(`r${i + 1}`)).join('\n') + '\n'; // ~3.2 MB; the newest 180 runs (~1.4 MB) take two 1 MB copy chunks
const NEW = OLD.split('\n').slice(400 - 180).join('\n'); // maxRuns 200 → the newest 180

// Armed only around prune(), so tsx and the test runner's own writes are untouched.
const PRELOAD = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const fault = process.env.FAULT;
const { writeSync, renameSync } = fs;
// The marker proves the fault fired inside prune, not some earlier crash.
const die = () => { writeSync.call(fs, 2, 'FAULT FIRED ' + fault + '\\n'); process.kill(process.pid, 'SIGKILL'); };
let writes = 0;
fs.writeSync = function (fd, buf, ...rest) {
  if (globalThis.__armed && fault === 'mid-write' && ++writes === 2) {
    writeSync.call(fs, fd, buf, 0, Math.floor(buf.length / 2));
    die();
  }
  return writeSync.call(fs, fd, buf, ...rest);
};
fs.renameSync = function (...args) {
  if (globalThis.__armed && fault === 'before-rename') die();
  const out = renameSync.apply(fs, args);
  if (globalThis.__armed && fault === 'after-rename') die();
  return out;
};
syncBuiltinESMExports();
`;

const CHILD = (file: string) => `
import { HistoryStore } from ${JSON.stringify(store)};
globalThis.__armed = true;
const r = new HistoryStore(${JSON.stringify(file)}).prune({ maxRuns: 200, maxBytes: 0, minRuns: 20 });
globalThis.__armed = false;
console.log(JSON.stringify(r));
`;

const prune = (fault: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-atomic-'));
  try {
    const file = join(dir, 'history.jsonl');
    writeFileSync(file, OLD);
    writeFileSync(join(dir, 'preload.mjs'), PRELOAD);
    writeFileSync(join(dir, 'child.ts'), CHILD(file));
    const env: NodeJS.ProcessEnv = { ...process.env, FAULT: fault };
    delete env.NODE_TEST_CONTEXT;
    const res = spawnSync(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(join(dir, 'preload.mjs')).href, join(dir, 'child.ts')], { cwd: join(here, '..'), env, encoding: 'utf8', timeout: 60_000 });
    return { res, content: readFileSync(file, 'utf8'), others: readdirSync(dir).filter((f) => !['history.jsonl', 'preload.mjs', 'child.ts'].includes(f)) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('without a fault, prune writes the newest 180 runs and leaves no temp file', () => {
  const { res, content, others } = prune('none');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(content, NEW);
  assert.deepEqual(others, []);
});

for (const [fault, expected] of [['mid-write', 'old'], ['before-rename', 'old'], ['after-rename', 'new']] as const) {
  test(`killed ${fault}: the history file is the ${expected} content, whole`, () => {
    const { res, content } = prune(fault);
    assert.match(res.stderr, new RegExp(`FAULT FIRED ${fault}`), `the fault must have fired\n${res.stdout}\n${res.stderr}`);
    assert.equal(res.stdout.trim(), '', 'prune must not have returned');
    assert.ok(content === OLD || content === NEW, `a partial file: ${content.length} chars`);
    assert.equal(content, expected === 'old' ? OLD : NEW);
  });
}
