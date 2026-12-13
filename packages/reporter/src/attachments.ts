import { isAbsolute, relative, sep } from 'node:path';
import type { AttachmentRef, TestRecord } from './types.js';

/** A Playnium markdown attachment up to this size is shown inline; a bigger one is linked. */
export const INLINE_MAX_BYTES = 64 * 1024;
/**
 * Inline text in one report, all tests together, counted as escaped HTML (`"` costs 6 bytes
 * there). Past it, attachments are linked: the HTML stays inside P-3 (≤ 2 MB at 5,000 tests)
 * however many tests fail with an explanation, whatever the explanation contains.
 */
export const INLINE_TOTAL_BYTES = 512 * 1024;

/** HTML-escapes text for an element body or a double- or single-quoted attribute. */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * What the report keeps of a Playwright attachment: no body, and a path relative to the
 * report folder, so a link still works when the report moves together with `test-results/`.
 * A file on another drive (Windows) has no relative path and is kept without one.
 */
export function attachmentRef(a: { name: string; contentType: string; path?: string }, attempt: number, reportDir: string): AttachmentRef {
  const ref: AttachmentRef = { attempt, name: a.name, contentType: a.contentType };
  if (a.path) {
    const rel = relative(reportDir, a.path);
    if (!isAbsolute(rel)) ref.path = rel.split(sep).join('/');
  }
  return ref;
}

/** Playnium's own diagnostics: markdown attachments named `playnium-*`. */
export const inlinable = (ref: AttachmentRef) => ref.contentType === 'text/markdown' && ref.name.startsWith('playnium-');

/** Playwright's trace (`use: { trace }`) is attached as `trace`, a zip. */
export const isTrace = (ref: AttachmentRef) => ref.name === 'trace' && ref.path !== undefined && ref.path.endsWith('.zip');

/**
 * A path that is safe to show inside a command people paste into a shell: letters, digits
 * and `._/-` only. Playwright's own output folders look like that; a path with a quote, `$`
 * or a space (test code can attach anything) gets a link and no command.
 */
export const shellSafePath = (path: string) => /^[A-Za-z0-9._\/-]+$/.test(path);

/**
 * The `href` for a stored path, each segment percent-encoded. Only relative paths: anything
 * absolute or with a scheme (`C:/…`, `/…`, `javascript:`) gets no link.
 */
export function attachmentHref(path: string): string | null {
  if (path.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)) return null;
  return path.split('/').map((s) => (s === '..' || s === '.' ? s : encodeURIComponent(s))).join('/');
}

/**
 * The bodies to show inline, for the latest run's failed tests (infrastructure failures are
 * not listed, so not read). `read` returns the text, or null when it is over INLINE_MAX_BYTES
 * or cannot be read. A body that would pass `total`, counted as escaped HTML, is linked
 * instead; reading stops there, so which bodies are inline does not depend on their sizes
 * further down.
 */
export function collectInline(tests: TestRecord[], read: (ref: AttachmentRef) => string | null | undefined, total = INLINE_TOTAL_BYTES): Map<AttachmentRef, string> {
  const inline = new Map<AttachmentRef, string>();
  let used = 0;
  for (const t of tests) {
    if (t.outcome !== 'unexpected' || t.category === 'infra' || !t.attachments) continue;
    for (const ref of t.attachments) {
      if (!inlinable(ref)) continue;
      const text = read(ref);
      if (text == null) continue;
      const bytes = Buffer.byteLength(esc(text));
      if (used + bytes > total) return inline;
      used += bytes;
      inline.set(ref, text);
    }
  }
  return inline;
}
