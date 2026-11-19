import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderStrictReport, type StrictCandidate } from '../src/strictMode.js';

// The two candidates the eval scenario (`/duplicates`) produces: a desktop Save button
// and its off-canvas mobile twin. The eval case is `test.fail()` and cannot assert on
// its own attachment, so the Verdict wording is pinned here.
const desktop: StrictCandidate = {
  aka: "getByRole('navigation', { name: 'Toolbar', exact: true }).getByRole('button', { name: 'Save' })",
  visible: true,
  inViewport: true,
  box: { x: 320, y: 162, width: 68, height: 38 },
  scope: "getByRole('navigation', { name: 'Toolbar', exact: true })",
  suggestion: "page.getByRole('navigation', { name: 'Toolbar', exact: true }).getByRole('button', { name: 'Save' })",
};
const offCanvas: StrictCandidate = {
  aka: "getByRole('navigation', { name: 'Mobile toolbar' }).getByRole('button', { name: 'Save' })",
  visible: true,
  inViewport: false,
  box: { x: -9999, y: 0, width: 68, height: 38 },
  scope: "getByRole('navigation', { name: 'Mobile toolbar', exact: true })",
  suggestion: "page.getByRole('navigation', { name: 'Mobile toolbar' }).getByRole('button', { name: 'Save' })",
};
const verdictOf = (report: string) => report.split('## Verdict\n')[1] ?? '';

test('verdict: one candidate in the viewport is named as the one to use', () => {
  const verdict = verdictOf(renderStrictReport([desktop, offCanvas]));
  assert.match(verdict, /^2 candidates are "visible" to Playwright, but only one is in the viewport/);
  assert.ok(verdict.includes(`page.${desktop.aka}`));
  assert.ok(!verdict.includes(`page.${offCanvas.aka}`));
});

test('verdict: candidates without details (unparsed aka) produce no recommendation', () => {
  const bare: StrictCandidate = { aka: "getByText('a').and(getByText('b'))", visible: null, inViewport: null, box: null, scope: null, suggestion: null };
  const report = renderStrictReport([bare, { ...bare }]);
  assert.equal(verdictOf(report).trim(), '');
  assert.match(report, /- visible: unknown/);
});

test('verdict: two candidates both in the viewport are told to scope, not to pick one', () => {
  const verdict = verdictOf(renderStrictReport([desktop, { ...offCanvas, inViewport: true }]));
  assert.match(verdict, /^2 candidates are visible and in the viewport/);
});
