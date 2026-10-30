#!/usr/bin/env node
// Forbid Playwright-internal imports and dynamic code evaluation in packages/*/src.
// Implements M1-S10 (internals) and the X-S01 grep (no eval). Zero deps.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RULES = [
  { re: /from\s+['"]playwright-core\/lib/, why: 'imports playwright-core internals' },
  { re: /from\s+['"]@playwright\/test\/lib/, why: 'imports @playwright/test internals' },
  { re: /require\(['"]playwright-core\/lib/, why: 'requires playwright-core internals' },
  { re: /\b(Page|Locator|BrowserContext|Frame)\.prototype\.\w+\s*=/, why: 'monkey-patches a Playwright prototype' },
  { re: /\bnew Function\(/, why: 'dynamic code evaluation (see docs/security.md T-2)', allowUntil: 'X-S01' },
  { re: /\beval\(/, why: 'dynamic code evaluation (see docs/security.md T-2)', allowUntil: 'X-S01' },
];

function* walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|js|mjs|cjs)$/.test(f)) yield p;
  }
}

const storyDone = (id) => {
  try {
    const dir = join(ROOT, 'docs', 'backlog');
    const f = readdirSync(dir).find((x) => x.startsWith(id + '-'));
    return f ? /^status:\s*done/m.test(readFileSync(join(dir, f), 'utf8')) : false;
  } catch { return false; }
};

const problems = [];
const warnings = [];
for (const pkg of readdirSync(join(ROOT, 'packages'))) {
  const src = join(ROOT, 'packages', pkg, 'src');
  try { statSync(src); } catch { continue; }
  for (const file of walk(src)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const r of RULES) {
        if (!r.re.test(line)) continue;
        const msg = `${relative(ROOT, file)}:${i + 1}: ${r.why}`;
        if (r.allowUntil && !storyDone(r.allowUntil)) warnings.push(`${msg} — allowed until ${r.allowUntil} is done`);
        else problems.push(msg);
      }
    });
  }
}

for (const w of warnings) console.warn('[internals] WARN ' + w);
if (problems.length) { console.error('[internals] FAIL\n - ' + problems.join('\n - ')); process.exit(1); }
console.log(`[internals] OK${warnings.length ? ` (${warnings.length} warning${warnings.length === 1 ? '' : 's'})` : ''}`);
