import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIsolation, runId } from '../src/isolation.js';

test('isolation: id, tag and prefix have the documented shape', () => {
  const isolation = createIsolation(3, 'ab12cd34');
  assert.equal(isolation.id, '3-ab12cd34');
  assert.equal(isolation.tag, 'pw-3-ab12cd34');
  assert.equal(isolation.prefix('order'), 'pw-3-ab12cd34-order');
});

test('isolation: two workers of one run never share an id; one worker always gets the same', () => {
  assert.notEqual(createIsolation(0, 'run').id, createIsolation(1, 'run').id);
  assert.equal(createIsolation(0, 'run').id, createIsolation(0, 'run').id);
});

test('isolation: the object cannot be changed by a test', () => {
  const isolation = createIsolation(0, 'run');
  assert.ok(Object.isFrozen(isolation));
  assert.throws(() => { (isolation as { id: string }).id = 'x'; });
});

test('run id: PLAYNIUM_RUN_ID is used when set', () => {
  assert.equal(runId({ PLAYNIUM_RUN_ID: 'build-812' }), 'build-812');
});

test('run id: unsafe characters are replaced and the length is capped', () => {
  assert.equal(runId({ PLAYNIUM_RUN_ID: ' refs/heads/main #7 ' }), 'refs-heads-main-7');
  assert.equal(runId({ PLAYNIUM_RUN_ID: 'x'.repeat(100) }).length, 32);
});

test('run id: without the variable it is 8 hex characters, stable within the process', () => {
  const first = runId({});
  assert.match(first, /^[0-9a-f]{8}$/);
  assert.equal(runId({}), first);
  // An unusable value falls back to the generated one instead of producing an empty id.
  assert.equal(runId({ PLAYNIUM_RUN_ID: '///' }), first);
});
