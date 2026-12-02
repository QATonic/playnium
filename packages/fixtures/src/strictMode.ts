import type { Locator, Page, TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { applyAkaChain, parseAkaChain } from './akaParser.js';

/**
 * Strict-mode explainer.
 *
 * Why: "strict mode violation: resolved to 2 elements" tells you *that* a locator
 * is ambiguous, not *why*. On SPAs the duplicate is usually a hidden mobile nav,
 * a cached view, or a second toast. This helper parses the error, re-resolves each
 * candidate, and attaches a report: visible?, in viewport?, bounding box, nearest
 * scoping ancestor, and a suggested scoped locator.
 *
 * Runs in the teardown of the `context` fixture (or of `page`, when a user's `context`
 * override bypasses ours); it only does work when a strict-mode error is present.
 */

const STRICT_RE = /strict mode violation: (.+?) resolved to (\d+) elements:([\s\S]*)/;
// Playwright prints one `aka <locator chain>` per candidate, one per line. Chains can
// contain nested parens and brackets, so take the rest of the line.
const AKA_RE = /aka ((?:getBy\w+|locator)\(.+?)\s*$/gm;

export interface StrictCandidate {
  aka: string;
  visible: boolean | null;
  inViewport: boolean | null;
  box: { x: number; y: number; width: number; height: number } | null;
  scope: string | null;
  suggestion: string | null;
}

/**
 * Rebuild a candidate's Locator from its `aka` text. The text is parsed into data and
 * applied through public Locator methods — it is never evaluated as code, because the
 * accessible names inside it come from the page under test (docs/security.md, T-2).
 * Returns null for chain shapes the parser does not support.
 */
function locatorFromAka(page: Page, aka: string): Locator | null {
  const steps = parseAkaChain(aka);
  if (!steps) return null;
  try {
    return applyAkaChain(page, steps);
  } catch {
    return null;
  }
}

const akasOf = (message: string): string[] =>
  [...(STRICT_RE.exec(message)?.[3] ?? '').matchAll(AKA_RE)].map((x) => x[1]!).filter(Boolean);

async function resolvesAny(page: Page, message: string): Promise<boolean> {
  for (const aka of akasOf(message)) {
    const loc = locatorFromAka(page, aka);
    if (loc && (await loc.count().catch(() => 0)) > 0) return true;
  }
  return false;
}

const listCandidates = (message: string): StrictCandidate[] =>
  akasOf(message).map((aka) => ({ aka, visible: null, inViewport: null, box: null, scope: null, suggestion: null }));

export async function explainStrictModeError(page: Page, message: string): Promise<StrictCandidate[] | null> {
  const m = STRICT_RE.exec(message);
  if (!m) return null;
  const akas = [...(m[3] ?? '').matchAll(AKA_RE)].map((x) => x[1]!).filter(Boolean);
  const out: StrictCandidate[] = [];

  for (const aka of akas) {
    const loc = locatorFromAka(page, aka);
    if (!loc) { out.push({ aka, visible: null, inViewport: null, box: null, scope: null, suggestion: null }); continue; }
    const first = loc.first();
    const visible = await first.isVisible().catch(() => null);
    const box = await first.boundingBox().catch(() => null);
    const info = await first
      .evaluate((el) => {
        const vp = { w: window.innerWidth, h: window.innerHeight };
        const r = el.getBoundingClientRect();
        const inViewport = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < vp.h && r.left < vp.w;
        // nearest ancestor that is a landmark or has a stable id / testid
        let a: HTMLElement | null = el.parentElement;
        let scope: string | null = null;
        while (a && a !== document.body) {
          const tid = a.getAttribute('data-testid') || a.getAttribute('data-test-id');
          const role = a.getAttribute('role');
          const tag = a.tagName.toLowerCase();
          if (tid) { scope = `getByTestId('${tid}')`; break; }
          if (a.id) { scope = `locator('#${CSS.escape(a.id)}')`; break; }
          if (role && ['dialog', 'navigation', 'main', 'banner', 'contentinfo', 'form', 'region'].includes(role)) {
            const name = a.getAttribute('aria-label');
            scope = name ? `getByRole('${role}', { name: '${name}' })` : `getByRole('${role}')`;
            break;
          }
          if (['nav', 'main', 'header', 'footer', 'aside', 'form', 'dialog'].includes(tag)) {
            const roleMap: Record<string, string> = { nav: 'navigation', header: 'banner', footer: 'contentinfo', aside: 'complementary' };
            const name = a.getAttribute('aria-label');
            scope = name ? `getByRole('${roleMap[tag] ?? tag}', { name: '${name}', exact: true })` : `getByRole('${roleMap[tag] ?? tag}')`;
            break;
          }
          a = a.parentElement;
        }
        return { inViewport, scope };
      })
      .catch(() => ({ inViewport: null as boolean | null, scope: null as string | null }));

    // Playwright's `aka` is usually already scoped; only prepend a scope when it is not.
    const alreadyScoped = info.scope ? aka.startsWith(info.scope.split('(')[0] + '(') : false;
    const suggestion = alreadyScoped ? `page.${aka}` : info.scope ? `page.${info.scope}.${aka}` : visible === false ? `${aka} — hidden duplicate; add .filter({ visible: true }) or scope it` : null;
    out.push({ aka, visible, inViewport: info.inViewport, box, scope: info.scope, suggestion });
  }
  return out;
}

export function renderStrictReport(candidates: StrictCandidate[]): string {
  const lines = ['# Playnium — strict mode violation explained', ''];
  candidates.forEach((c, i) => {
    lines.push(`## Candidate ${i + 1}: \`${c.aka}\``);
    lines.push(`- visible: ${c.visible ?? 'unknown'}`);
    lines.push(`- in viewport: ${c.inViewport ?? 'unknown'}`);
    lines.push(`- box: ${c.box ? `${Math.round(c.box.x)},${Math.round(c.box.y)} ${Math.round(c.box.width)}×${Math.round(c.box.height)}` : 'none'}`);
    lines.push(`- nearest scope: ${c.scope ? `\`${c.scope}\`` : 'none found'}`);
    if (c.suggestion) lines.push(`- suggestion: \`${c.suggestion}\``);
    lines.push('');
  });
  const visibleOnes = candidates.filter((c) => c.visible);
  const inViewport = candidates.filter((c) => c.inViewport);
  lines.push('## Verdict');
  if (visibleOnes.length === 1) {
    lines.push(`Only one candidate is visible. Playwright does not filter hidden duplicates automatically; use \`.filter({ visible: true })\` or the scoped suggestion above.`);
  } else if (inViewport.length === 1) {
    const c = inViewport[0]!;
    lines.push(`${visibleOnes.length} candidates are "visible" to Playwright, but only one is in the viewport — the other is off-canvas (likely a mobile drawer or hidden panel). Use:`);
    lines.push('', '```ts', `page.${c.aka}`, '```');
  } else if (visibleOnes.length > 1) {
    lines.push(`${visibleOnes.length} candidates are visible and in the viewport. Scope the locator to a container (see suggestions) rather than reaching for .first().`);
  }
  return lines.join('\n');
}

/** Attach the explanation to the test when a strict-mode error occurred. */
export async function attachStrictModeExplanation(page: Page, testInfo: TestInfo): Promise<void> {
  await attachStrictModeExplanationFromPages([page], testInfo);
}

/**
 * The same, for a test that may have several pages: the error does not say which page the
 * locator ran on, so the report comes from the first open page where a candidate still
 * resolves. When none does (the page navigated or re-rendered after the error), the
 * candidates are listed without details.
 * Internal: the fixture calls it with every page of the test's context.
 */
export async function attachStrictModeExplanationFromPages(pages: Page[], testInfo: TestInfo): Promise<void> {
  const err = testInfo.errors.find((e) => e.message && STRICT_RE.test(e.message));
  if (!err?.message) return;
  const open = pages.filter((p) => !p.isClosed());
  if (open.length === 0) return;
  // Choose with count(), which does not wait. Explaining on a page where the candidates do
  // not exist would wait in boundingBox() until the teardown runs out of time.
  let page: Page | undefined;
  for (const p of open) {
    if (await resolvesAny(p, err.message)) { page = p; break; }
  }
  const candidates = page ? await explainStrictModeError(page, err.message).catch(() => null) : listCandidates(err.message);
  if (!candidates || candidates.length === 0) return;
  let body = renderStrictReport(candidates);
  if (!page) body += '\nNone of the candidates is on the page any more (it navigated or re-rendered after the error), so they are listed without details.\n';
  // Write to the test's output dir so it sits next to trace.zip and error-context.md.
  const file = testInfo.outputPath('playnium-strict-mode.md');
  await writeFile(file, body, 'utf8').catch(() => undefined);
  await testInfo.attach('playnium-strict-mode.md', { path: file, contentType: 'text/markdown' }).catch(async () => {
    await testInfo.attach('playnium-strict-mode.md', { body, contentType: 'text/markdown' });
  });
}
