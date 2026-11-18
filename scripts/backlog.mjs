#!/usr/bin/env node
/**
 * Backlog tool. Zero deps.
 *   node scripts/backlog.mjs validate   — check every story's frontmatter; exit 1 on problems
 *   node scripts/backlog.mjs next       — print the next unblocked `todo` story in plan order
 *   node scripts/backlog.mjs list       — table of all stories
 *   node scripts/backlog.mjs set <id> <status> — update a story's status (used by /pick-story)
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'docs', 'backlog');
const PLAN = join(ROOT, 'docs', 'plan.md');

const STATUSES = ['todo', 'in-progress', 'review', 'done', 'blocked'];
const SIZES = ['S', 'M', 'L'];
const AGENTS = ['fixture-author', 'reporter-dev', 'docs-writer', 'human'];
const REQUIRED = ['id', 'title', 'module', 'epic', 'status', 'size', 'agent', 'blocked-by', 'prd'];

function parseFrontmatter(text) {
  // \r?\n: Windows checkouts with core.autocrlf=true have CRLF working files.
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if (val.startsWith('[') && val.endsWith(']')) {
      val = val.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
    } else if (/^\d+$/.test(val)) val = Number(val);
    fm[key] = val;
  }
  return fm;
}

function load() {
  const stories = [];
  for (const f of readdirSync(DIR)) {
    if (!f.endsWith('.md') || f === 'README.md') continue;
    const path = join(DIR, f);
    const text = readFileSync(path, 'utf8');
    const fm = parseFrontmatter(text);
    stories.push({ file: f, path, text, fm });
  }
  return stories;
}

function planOrder() {
  // Story ids in the order they appear in plan.md's "Story order" section.
  const text = readFileSync(PLAN, 'utf8');
  const section = text.split('## Story order')[1]?.split('\n## ')[0] ?? '';
  const ids = [...section.matchAll(/\b([A-Z]\d?-S\d{2})\b/g)].map((m) => m[1]);
  return [...new Set(ids)];
}

function validate(stories) {
  const problems = [];
  const ids = new Set();
  for (const s of stories) {
    const where = `docs/backlog/${s.file}`;
    if (!s.fm) { problems.push(`${where}: missing frontmatter`); continue; }
    for (const k of REQUIRED) if (!(k in s.fm)) problems.push(`${where}: missing '${k}'`);
    if (s.fm.id && ids.has(s.fm.id)) problems.push(`${where}: duplicate id ${s.fm.id}`);
    ids.add(s.fm.id);
    if (s.fm.id && !s.file.startsWith(s.fm.id + '-')) problems.push(`${where}: filename must start with '${s.fm.id}-'`);
    if (!STATUSES.includes(s.fm.status)) problems.push(`${where}: status '${s.fm.status}' not in ${STATUSES.join('|')}`);
    if (!SIZES.includes(s.fm.size)) problems.push(`${where}: size '${s.fm.size}' not in S|M|L`);
    if (!AGENTS.includes(s.fm.agent)) problems.push(`${where}: agent '${s.fm.agent}' unknown`);
    if (!Array.isArray(s.fm['blocked-by'])) problems.push(`${where}: blocked-by must be a list`);
    for (const h of ['## Why', '## Scope', '## Acceptance criteria']) if (!s.text.includes(h)) problems.push(`${where}: missing section '${h}'`);
    if (!/- \[[ x]\]/.test(s.text)) problems.push(`${where}: acceptance criteria must be checkboxes`);
    if (s.fm.status === 'done' && /- \[ \]/.test(s.text)) problems.push(`${where}: status done but unchecked criteria remain`);
  }
  for (const s of stories) {
    for (const b of s.fm?.['blocked-by'] ?? []) if (!ids.has(b)) problems.push(`docs/backlog/${s.file}: blocked-by '${b}' does not exist`);
  }
  const order = planOrder();
  for (const s of stories) if (s.fm?.id && !order.includes(s.fm.id)) problems.push(`docs/plan.md: story ${s.fm.id} is not in 'Story order'`);
  for (const id of order) if (!ids.has(id)) problems.push(`docs/plan.md: 'Story order' references unknown story ${id}`);
  return problems;
}

function next(stories) {
  const byId = new Map(stories.map((s) => [s.fm.id, s]));
  const order = planOrder();
  const sized = { S: 0, M: 1, L: 2 };
  const candidates = stories
    .filter((s) => s.fm.status === 'todo')
    .filter((s) => s.fm['blocked-by'].every((b) => byId.get(b)?.fm.status === 'done'))
    .sort((a, b) => {
      const ia = order.indexOf(a.fm.id), ib = order.indexOf(b.fm.id);
      if (ia !== ib) return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
      return sized[a.fm.size] - sized[b.fm.size] || a.fm.id.localeCompare(b.fm.id);
    });
  return candidates[0] ?? null;
}

function setStatus(stories, id, status) {
  if (!STATUSES.includes(status)) throw new Error(`bad status ${status}`);
  const s = stories.find((x) => x.fm.id === id);
  if (!s) throw new Error(`no story ${id}`);
  const updated = s.text.replace(/^status:.*$/m, `status: ${status}`);
  writeFileSync(s.path, updated, 'utf8');
  return s;
}

const [cmd, ...args] = process.argv.slice(2);
const stories = load();

if (cmd === 'validate' || !cmd) {
  const problems = validate(stories);
  if (problems.length) { console.error('[backlog] INVALID\n - ' + problems.join('\n - ')); process.exit(1); }
  console.log(`[backlog] OK — ${stories.length} stories`);
} else if (cmd === 'next') {
  const s = next(stories);
  if (!s) { console.log('[backlog] no unblocked todo stories'); process.exit(2); }
  console.log(`${s.fm.id}\t${s.fm.size}\t${s.fm.agent}\t${s.fm.title}\n${s.path}`);
} else if (cmd === 'list') {
  const rows = stories.sort((a, b) => a.fm.id.localeCompare(b.fm.id));
  console.log('| id | status | size | agent | blocked-by | title |\n|---|---|---|---|---|---|');
  for (const s of rows) console.log(`| ${s.fm.id} | ${s.fm.status} | ${s.fm.size} | ${s.fm.agent} | ${s.fm['blocked-by'].join(', ') || '—'} | ${s.fm.title} |`);
} else if (cmd === 'set') {
  const [id, status] = args;
  const s = setStatus(stories, id, status);
  console.log(`[backlog] ${id} → ${status} (${s.file})`);
} else {
  console.error('usage: backlog.mjs validate|next|list|set <id> <status>');
  process.exit(1);
}
