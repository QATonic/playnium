/**
 * Error-signature normalization.
 *
 * Two failures are "the same failure" when they differ only in volatile detail:
 * timings, ids, pixel coordinates, file paths, element counts, attempt numbers.
 * We strip those so clustering groups the strict-mode violation on `getByRole('button')`
 * across 40 tests even though each prints a different bounding box.
 *
 * The signature is the first line plus, when the message names one, the target locator
 * (M4-S03): Playwright prints `expect(locator).toBeVisible() failed` on the first line and
 * the locator further down, so a first-line signature put every `toBeVisible()` failure of a
 * suite in one cluster. Expected and received values never enter the signature.
 */

// Order matters: a rule must run before any later rule that would eat part of what it
// matches (a UUID's first group is also a hex id; a timestamp's year is also a long number).
// The optional third entry is a substring the rule cannot match without: a cheap `includes`
// skips the regex scan, which is most of the cost on a long line (docs/performance.md).
const RULES: Array<[RegExp, string, string?]> = [
  [/\r?\n[\s\S]*$/, ''],                                  // first line only
  // A bare `Error: ` prefix says nothing; `TimeoutError: ` names the class, so it stays.
  [/\bError:\s*/g, '', 'Error:'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>', '-'],
  // ISO 8601 date-time: `T` or a space, optional seconds, fraction and zone.
  [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<time>', '-'],
  // A whole URL, before the path and number rules take it apart. The error kind around it
  // (`net::ERR_CONNECTION_REFUSED at …`) is what tells failures apart, not the page.
  [/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s'"`<>]+/gi, '<url>', '://'],
  [/\b(?:(?:\d{1,3}\.){3}\d{1,3}|localhost)(?::\d{1,5})?\b/g, '<host>'],
  // `.nth(7)` and `>> nth=7`: which match of a locator, not which locator.
  [/\bnth([(=])\d+/g, 'nth$1<n>', 'nth'],
  // Generated element ids: `#row-48214`, `#item_3`. The stem stays.
  [/(#[A-Za-z][\w-]*?[-_])\d+\b/g, '$1<n>', '#'],
  [/\b\d+(\.\d+)?\s?(ms|s|px)\b/g, '<n>'],               // durations, pixels
  [/\b0x[0-9a-f]+\b/gi, '<hex>', '0x'],
  [/\b[0-9a-f]{8,}\b/gi, '<id>'],
  [/\b\d{3,}\b/g, '<n>'],                                 // long numbers (ports, ids)
  [/(\/[\w.-]+){2,}/g, '<path>', '/'],                    // unix paths
  [/[A-Z]:\\[^\s]+/g, '<path>', ':\\'],                   // windows paths
  [/resolved to \d+ elements/g, 'resolved to <n> elements', 'resolved to'],
  [/attempt #?\d+/gi, 'attempt <n>'],
  [/\s+/g, ' '],
];

const TARGET = ' · locator: ';

const normalize = (text: string) => {
  let s = text.trim();
  for (const [re, rep, needs] of RULES) if (!needs || s.includes(needs)) s = s.replace(re, rep);
  return s.trim();
};

export function errorSignature(message: string): string {
  const head = normalize(message).slice(0, 240);
  const target = errorTarget(message);
  return target === null ? head : head + TARGET + normalize(target).slice(0, 160);
}

export function errorHead(message: string): string {
  return message.trim().split(/\r?\n/)[0]?.slice(0, 200) ?? '';
}

/** The locator part of a signature, or null when the signature has none. For display. */
export function signatureTarget(signature: string): string | null {
  const at = signature.lastIndexOf(TARGET);
  return at < 0 ? null : signature.slice(at + TARGET.length);
}

// Playwright colours matcher output; colour codes sit between `Locator:` and the locator.
export const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
// The target is near the top: a header of a few lines, then the Call log's first entries.
const SCAN_LINES = 40;
const LOCATOR_LINE = /^\s*Locator:\s*(\S.*?)\s*$/;
const CALL_LOG = /^\s*Call log:\s*$/i;
// A Call log entry that waits for a locator. Other entries (navigation, requests, retries)
// name no element. A selector engine name like `internal:role=` never starts the text.
const WAITING_FOR = /^\s*-\s+waiting for ((?:locator|getBy[A-Za-z]+|frameLocator)\(.*?)(?:\s+to be (?:visible|hidden|attached|detached))?\s*$/;

/**
 * The locator a failure is about, as Playwright printed it, or null. An expect failure names
 * it on a `Locator:` line below the first line; an action (click, fill, …) names it in the
 * first `- waiting for …` entry of its Call log. Source snippets and stack frames come after
 * both and are never read.
 */
export function errorTarget(message: string): string | null {
  const lines = message.split(/\r?\n/, SCAN_LINES);
  let inCallLog = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.replace(ANSI, '');
    if (inCallLog) {
      if (!line.trim()) return null; // end of the Call log
      const waiting = WAITING_FOR.exec(line);
      if (waiting) return waiting[1]!;
      continue;
    }
    const locator = LOCATOR_LINE.exec(line);
    if (locator) return locator[1]!;
    if (CALL_LOG.test(line)) inCallLog = true;
    // A source snippet or a stack frame ends the header: nothing after it is the target.
    else if (/^\s*(?:>?\s*\d+\s*\||at\s)/.test(line)) return null;
  }
  return null;
}
