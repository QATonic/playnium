/**
 * Redaction of secrets and personal data in error text (docs/security.md, T-4).
 *
 * Error headlines end up in `history.jsonl`, `summary.json` and the HTML report, and
 * `summary.json` is the file people share. Each rule replaces what it matches with
 * `[redacted:<kind>]`, so the headline stays readable and two failures that differ only
 * in a token still cluster together.
 *
 * This is pattern matching, so it is best-effort: it catches the shapes below, not every
 * secret. Rules err toward redacting.
 *
 * Two things every rule has to respect:
 *   - No `\b` in front of a secret. Tokens show up glued to `_`, `%22` or other word
 *     characters (`session_eyJ…`), where `\b` does not match.
 *   - Bounded repetition before the anchor character (`@`, `://`). An unbounded `x+@`
 *     retried from every position is quadratic on a long line with no `@` in it.
 */
export interface RedactOptions {
  /** Extra patterns, applied after the builtins. Every match becomes `[redacted:custom]`. */
  patterns?: RegExp[];
  /** Apply the builtin rules. Default true. */
  builtins?: boolean;
}

type Rule = [kind: string, pattern: RegExp, replace: (match: string, ...groups: string[]) => string];

const mark = (kind: string) => `[redacted:${kind}]`;

// Names whose value is a credential, in `name=value` form (query string, fragment, form
// body). Suffix match, so `access_token`, `api_key`, `client_secret`, `X-Amz-Signature`,
// `PHPSESSID` and `jsessionid` are each covered by one entry.
const SECRET_NAME =
  '[\\w.-]*(?:token|key|secret|password|passwd|pwd|pass|signature|authorization|auth|session_?id|sessid)|sig|code|otp|pin|sid|session';

// After "Bearer"/"Basic" comes either a credential or an ordinary word ("Basic
// authentication failed"). Credentials have digits, mixed case, or are long and
// punctuated; words are not.
const looksLikeCredential = (value: string) =>
  /\d/.test(value) || /[a-z][A-Z]/.test(value) || (value.length >= 20 && /[._~+\/=%-]/.test(value));

// Order matters: a JWT inside "Bearer <jwt>" or "?token=<jwt>" is labelled as a JWT first,
// and URL credentials go before emails because "pass@host.com" also looks like an email.
const BUILTINS: Rule[] = [
  // Three base64url segments; header and payload are JSON objects, so both start "eyJ".
  ['jwt', /eyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, () => mark('jwt')],
  // The separator may be URL-encoded, and so may the value ("Bearer%20abc%2Fdef").
  ['bearer', /(?<![A-Za-z])Bearer(?:\s+|%20)([A-Za-z0-9._~+\/%-]{8,}=*)/gi, (m, value) => (looksLikeCredential(value!) ? mark('bearer') : m)],
  ['basic', /(?<![A-Za-z])Basic(?:\s+|%20)([A-Za-z0-9+\/%]{8,}=*)/gi, (m, value) => (looksLikeCredential(value!) ? mark('basic') : m)],
  // AWS access key ids: a known 4-letter prefix and exactly 16 more characters.
  ['aws-key', /(?<![A-Z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[A-Z0-9]{16}(?![A-Z0-9])/g, () => mark('aws-key')],
  // name=value, optionally `user[name]=value`. The value runs to the next `&`, `#` or space.
  ['query', new RegExp(`(?<![\\w.-])((?:${SECRET_NAME})\\]?=)[^&#\\s<>]+`, 'gi'), (_m, name) => name + mark('query')],
  // scheme://user:password@host — the password may itself contain `@` or `/`, so take
  // everything up to the last `@` before a space, `?` or `#`. `host:8080/…@…` is not
  // userinfo: a colon followed by a port number and a path does not start a password.
  ['credentials', /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s\/?#:@]{0,256}:(?!\d{1,5}(?:[\/?#\s]|$))[^\s?#]{0,512}@/gi, (_m, scheme) => `${scheme}${mark('credentials')}@`],
  // scheme://token@host — userinfo with no password part.
  ['credentials', /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s\/?#:@]{1,256}@/gi, (_m, scheme) => `${scheme}${mark('credentials')}@`],
  // The domain needs a dot and an alphabetic TLD, so "user@localhost" and "@scope/pkg" are
  // kept. `%40` is an encoded `@`. RFC limits: local part 64, label 63.
  ['email', /[\p{L}\p{N}._%+-]{1,64}(?:@|%40)[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}(?![A-Za-z0-9-])/gu, () => mark('email')],
];

/** Builds the function the reporter applies to an error line before storing it. */
export function createRedactor(options?: RedactOptions | null): (text: string) => string {
  const opts = options ?? {};
  const rules: Rule[] = opts.builtins === false ? [] : [...BUILTINS];
  (opts.patterns ?? []).forEach((pattern, i) => {
    // Fail at startup: silently skipping a pattern would mean silently not redacting.
    if (!(pattern instanceof RegExp)) throw new TypeError(`@playnium/reporter: redact.patterns[${i}] must be a RegExp`);
    // A fresh copy that is global and not sticky: replaces every match anywhere in the
    // line and never shares lastIndex with the caller's RegExp.
    const flags = pattern.flags.replace(/[gy]/g, '') + 'g';
    // An empty match (e.g. /x*/) would otherwise insert a marker between every character.
    rules.push(['custom', new RegExp(pattern.source, flags), (m) => (m === '' ? m : mark('custom'))]);
  });
  return (text) => {
    let out = text;
    for (const [, pattern, replace] of rules) out = out.replace(pattern, replace);
    return out;
  };
}
