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
import { createHash } from 'node:crypto';

type Rule = [pattern: RegExp, replacement: string, needs?: string];

// A UUID, a timestamp, which match of a locator, and generated ids are volatile both in an
// error line and in a locator.
const UUID: Rule = [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>', '-'];
// ISO 8601 date-time: `T` or a space, optional seconds, fraction and zone. A bare date stays.
const TIME: Rule = [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<time>', '-'];
// `.nth(7)` and `>> nth=7`: which match of a locator, not which locator.
const NTH: Rule = [/\bnth([(=])\d+/g, 'nth$1<n>', 'nth'];
// Generated element ids: `#row-48214`, `#item_512`. Three digits or more: `#tab-1` and
// `#step_2` are written by hand and name different elements.
const GENERATED_ID: Rule = [/(#[A-Za-z][\w-]*?[-_])\d{3,}\b/g, '$1<n>', '#'];
const HEX_ID: Rule = [/\b[0-9a-f]{8,}\b/gi, '<id>'];
const SPACES: Rule = [/\s+/g, ' '];

// Order matters: a rule must run before any later rule that would eat part of what it
// matches (a URL holds ids and timestamps; a UUID's first group is also a hex id; a
// timestamp's year is also a long number). The optional third entry is a substring the rule
// cannot match without: a cheap `includes` skips the regex scan, which is most of the cost
// on a long line (docs/performance.md).
const LINE_RULES: Rule[] = [
  [/\r?\n[\s\S]*$/, ''],                                  // first line only
  // A bare `Error: ` prefix says nothing; `TimeoutError: ` names the class, so it stays.
  [/\bError:\s*/g, '', 'Error:'],
  // A whole URL, before the other rules take it apart. The error kind around it
  // (`net::ERR_CONNECTION_REFUSED at …`) is what tells failures apart, not the page.
  [/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s'"`<>]+/gi, '<url>', '://'],
  UUID,
  TIME,
  // A socket address. The port is required, so a version like `1.2.3.4` is not a host.
  [/(?:\b(?:(?:\d{1,3}\.){3}\d{1,3}|localhost)|\[?::1\]?):\d{1,5}\b/g, '<host>', ':'],
  NTH,
  GENERATED_ID,
  [/\b\d+(\.\d+)?\s?(ms|s|px)\b/g, '<n>'],               // durations, pixels
  [/\b0x[0-9a-f]+\b/gi, '<hex>'],
  HEX_ID,
  [/\b\d{3,}\b/g, '<n>'],                                 // long numbers (ports, ids)
  [/(\/[\w.-]+){2,}/g, '<path>', '/'],                    // unix paths
  [/[A-Z]:\\[^\s]+/g, '<path>', ':\\'],                   // windows paths
  [/resolved to \d+ elements/g, 'resolved to <n> elements', 'resolved to'],
  [/attempt #?\d+/gi, 'attempt <n>'],
  SPACES,
];

// A locator is written by the test author, so most of it is meaning: `getByText('Error 404')`
// and `getByText('Error 500')`, or links to `/login` and `/logout`, are different targets.
// Only what is generated at run time goes.
const TARGET_RULES: Rule[] = [UUID, TIME, NTH, GENERATED_ID, HEX_ID, SPACES];

const TARGET = ' · locator: ';
const MAX_HEAD = 240;
const MAX_TARGET = 160;

const normalize = (text: string, rules: Rule[]) => {
  let s = text.trim();
  for (const [re, rep, needs] of rules) if (!needs || s.includes(needs)) s = s.replace(re, rep);
  return s.trim();
};

// Chained locators share their start and differ at the leaf: keep both ends.
const clip = (s: string, max: number, keepStart: number) => (s.length <= max ? s : `${s.slice(0, keepStart)}…${s.slice(-(max - keepStart - 1))}`);

export function errorSignature(message: string): string {
  return signatureOf(message, errorTarget(message));
}

/** `errorSignature` for a caller that already has the target, redacted. */
export function signatureOf(message: string, target: string | null): string {
  // The separator is reserved for the locator; a first line that contains it is rewritten
  // so the report never reads a false locator out of it.
  const head = normalize(message, LINE_RULES).slice(0, MAX_HEAD).split(TARGET).join(' · ');
  if (target === null) return head;
  // Only the ends of a long locator survive the final clip, so only the ends are normalized:
  // a 4,000-char locator costs what a 600-char one does.
  return head + TARGET + clip(normalize(clip(target, 600, 300), TARGET_RULES), MAX_TARGET, 60);
}

export function errorHead(message: string): string {
  return message.trim().split(/\r?\n/)[0]?.slice(0, 200) ?? '';
}

/** The locator part of a signature, or null when the signature has none. For display. */
export function signatureTarget(signature: string): string | null {
  const at = signature.indexOf(TARGET);
  return at < 0 ? null : signature.slice(at + TARGET.length);
}

/**
 * Bump when a change gives an error that is already out there another signature: to the rules,
 * the clipping or the format above, or to the builtin redaction rules, which run first. A
 * consumer comparing ids between runs then sees a new scheme, not every failure fixed and as
 * many new ones. `corpus.test.ts` pins an id with an example of each rule; a rule that is new,
 * or changed only for errors it has no example of, is for the author to remember.
 */
const SIGNATURE_VERSION = 1;

/** A cluster's id in `summary.json` (M4-S16): the signature is an internal format, and long. */
export function clusterId(signature: string): string {
  // UTF-16: a clip can halve an emoji, and in UTF-8 every half is the same replacement character.
  return `v${SIGNATURE_VERSION}-${createHash('sha256').update(signature, 'utf16le').digest('hex').slice(0, 12)}`;
}

// Playwright colours matcher output; colour codes sit between `Locator:` and the locator.
export const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
/**
 * Ends a line that was cut at its length limit. The cut can leave the first half of a token
 * or an email, which no redaction rule matches: drop the run of token characters there (walked
 * by hand: a `[...]+$` regex is quadratic). The marker keeps a line that was one unbroken
 * blob, and so its signature, from being empty.
 */
export function endAtToken(cut: string): string {
  let end = cut.length;
  while (end > 0 && TOKEN_CHAR.test(cut[end - 1]!)) end--;
  return cut.slice(0, end) + '[truncated]';
}
const TOKEN_CHAR = /[A-Za-z0-9._~+\/=%@:-]/;

// The target is near the top: a header of a few lines, then the Call log's first entries.
const SCAN_LINES = 40;
// Lines are cut before any regex runs: no pattern here may cost more than linear time on a
// line of any length (the reporter's 4,000-char cap on a first line, same reason).
const MAX_LINE = 4000;
// Every pattern is anchored and has no two adjacent repetitions that can trade characters,
// so each runs in linear time; trailing space is trimmed in code, not in the pattern.
const LOCATOR_LINE = /^\s*Locator:[ \t]*(\S.*)$/;
const CALL_LOG = /^\s*Call log:\s*$/i;
// A Call log entry that waits for a locator. Other entries (navigation, requests, retries)
// name no element. A selector engine name like `internal:role=` never starts the text.
const WAITING_FOR = /^\s*-[ \t]+waiting for ((?:locator|getBy[A-Za-z]+|frameLocator)\(.*)$/;
const WAIT_STATES = [' to be visible', ' to be hidden', ' to be attached', ' to be detached'];
// A source snippet (`  29 | …`, `> 30 | …`) or an indented stack frame (`    at fn (…)`).
const SNIPPET = /^>?[ \t]*\d+[ \t]*\|/;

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
    const raw = lines[i]!;
    const line = raw.length <= MAX_LINE ? raw.replace(ANSI, '') : endAtToken(raw.slice(0, MAX_LINE).replace(ANSI, ''));
    if (inCallLog) {
      if (!line.trim()) return null; // end of the Call log
      const waiting = WAITING_FOR.exec(line);
      if (!waiting) continue;
      let target = waiting[1]!.trimEnd();
      for (const state of WAIT_STATES) if (target.endsWith(state)) target = target.slice(0, -state.length);
      return target;
    }
    const locator = LOCATOR_LINE.exec(line);
    if (locator) return locator[1]!.trimEnd();
    if (CALL_LOG.test(line)) { inCallLog = true; continue; }
    // A source snippet or a stack frame ends the header: nothing after it is the target. A
    // custom expect message may have a line starting "at …", but not an indented one.
    const trimmed = line.trimStart();
    if (SNIPPET.test(trimmed) || (trimmed.startsWith('at ') && trimmed.length < line.length)) return null;
  }
  return null;
}
