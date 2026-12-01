import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { attachStrictModeExplanationFromPages } from '../src/strictMode.js';

// Which page the explainer reports on (M1-S15). Real pages are covered by the eval; these
// fakes pin the choice and, above all, that a page without the candidates is never asked
// for anything that waits (boundingBox, evaluate): that waited out the test timeout.

const MESSAGE = [
  "strict mode violation: getByRole('button', { name: 'Save' }) resolved to 2 elements:",
  "    1) <button>Save</button> aka getByRole('navigation', { name: 'Toolbar', exact: true }).getByRole('button', { name: 'Save' })",
  "    2) <button>Save</button> aka getByRole('navigation', { name: 'Mobile toolbar' }).getByRole('button', { name: 'Save' })",
  '',
].join('\n');

function fakePage(name: string, matches: number, closed = false) {
  const waited: string[] = [];
  const locator: Record<string, unknown> = {};
  const self = () => locator;
  Object.assign(locator, {
    getByRole: self, locator: self, filter: self, first: self, last: self, nth: self,
    count: async () => matches,
    isVisible: async () => matches > 0,
    boundingBox: async () => {
      if (matches === 0) { waited.push(`${name}.boundingBox`); throw new Error('would wait for the element'); }
      return { x: 1, y: 2, width: 3, height: 4 };
    },
    evaluate: async () => {
      if (matches === 0) { waited.push(`${name}.evaluate`); throw new Error('would wait for the element'); }
      return { inViewport: true, scope: null };
    },
  });
  const page = { getByRole: self, locator: self, isClosed: () => closed, name } as unknown as Page;
  return { page, waited };
}

function fakeTestInfo(errors: { message?: string }[]) {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-strict-'));
  const attached: { name: string; body: string }[] = [];
  const info = {
    errors,
    outputPath: (name: string) => join(dir, name),
    attach: async (name: string, opts: { path?: string; body?: string }) => {
      const { readFileSync } = await import('node:fs');
      attached.push({ name, body: opts.body ?? readFileSync(opts.path!, 'utf8') });
    },
  } as unknown as TestInfo;
  return { info, attached, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('reports from the first page where a candidate resolves, without waiting on the others', async () => {
  const a = fakePage('a', 0);
  const b = fakePage('b', 1);
  const t = fakeTestInfo([{ message: MESSAGE }]);
  try {
    await attachStrictModeExplanationFromPages([a.page, b.page], t.info);
    assert.equal(t.attached.length, 1);
    assert.equal(t.attached[0]!.name, 'playnium-strict-mode.md');
    assert.match(t.attached[0]!.body, /- visible: true/);
    assert.match(t.attached[0]!.body, /- box: 1,2 3×4/);
    assert.deepEqual(a.waited, []);
  } finally { t.cleanup(); }
});

test('no page has the candidates: lists them without details and waits on nothing', async () => {
  const a = fakePage('a', 0);
  const b = fakePage('b', 0);
  const t = fakeTestInfo([{ message: MESSAGE }]);
  try {
    await attachStrictModeExplanationFromPages([a.page, b.page], t.info);
    assert.equal(t.attached.length, 1);
    const body = t.attached[0]!.body;
    assert.match(body, /Candidate 1: `getByRole\('navigation', \{ name: 'Toolbar', exact: true \}\)/);
    assert.match(body, /Candidate 2: `getByRole\('navigation', \{ name: 'Mobile toolbar' \}\)/);
    assert.doesNotMatch(body, /- visible: (true|false)/);
    assert.match(body, /listed without details/);
    assert.deepEqual([...a.waited, ...b.waited], []);
  } finally { t.cleanup(); }
});

test('closed pages are skipped; with no open page nothing is attached', async () => {
  const closed = fakePage('closed', 1, true);
  const open = fakePage('open', 1);
  const t1 = fakeTestInfo([{ message: MESSAGE }]);
  const t2 = fakeTestInfo([{ message: MESSAGE }]);
  try {
    await attachStrictModeExplanationFromPages([closed.page, open.page], t1.info);
    assert.equal(t1.attached.length, 1);
    await attachStrictModeExplanationFromPages([closed.page], t2.info);
    assert.equal(t2.attached.length, 0);
  } finally { t1.cleanup(); t2.cleanup(); }
});

test('no strict-mode error: nothing is attached and no page is touched', async () => {
  const a = fakePage('a', 0);
  const t = fakeTestInfo([{ message: 'Timeout 1000ms exceeded' }, {}]);
  try {
    await attachStrictModeExplanationFromPages([a.page], t.info);
    assert.equal(t.attached.length, 0);
    assert.deepEqual(a.waited, []);
  } finally { t.cleanup(); }
});
