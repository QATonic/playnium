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
 */
export interface RedactOptions {
  /** Extra patterns, applied after the builtins. Every match becomes `[redacted:custom]`. */
  patterns?: RegExp[];
  /** Apply the builtin rules. Default true. */
  builtins?: boolean;
}

type Rule = [kind: string, pattern: RegExp, replace: (match: string, ...groups: string[]) => string];

const mark = (kind: string) => `[redacted:${kind}]`;

// Query-parameter names whose value is a credential. Suffix match, so `access_token`,
// `api_key`, `client_secret` and `X-Amz-Signature` are covered by one entry each.
const SECRET_PARAM = '[\\w.-]*(?:token|key|secret|password|passwd|pwd|signature|auth)|sig|code|sid|session';

// After "Bearer"/"Basic" comes either a credential or an ordinary word ("Basic
// authentication failed"). Credentials have digits, mixed case, or length; words do not.
const looksLikeCredential = (value: string) => /\d/.test(value) || /[a-z][A-Z]/.test(value) || value.length >= 20;

// Order matters: a JWT inside "Bearer <jwt>" or "?token=<jwt>" is labelled as a JWT first,
// and URL credentials go before emails because "pass@host.com" also looks like an email.
const BUILTINS: Rule[] = [
  // Three base64url segments; header and payload are JSON objects, so both start "eyJ".
  ['jwt', /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, () => mark('jwt')],
  ['bearer', /\bBearer\s+([A-Za-z0-9._~+\/-]{8,}=*)/gi, (m, value) => (looksLikeCredential(value!) ? mark('bearer') : m)],
  ['basic', /\bBasic\s+([A-Za-z0-9+\/]{8,}=*)/gi, (m, value) => (looksLikeCredential(value!) ? mark('basic') : m)],
  // AWS access key ids: a known 4-letter prefix and 16 more characters.
  ['aws-key', /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[A-Z0-9]{16}\b/g, () => mark('aws-key')],
  ['query', new RegExp(`([?&](?:${SECRET_PARAM})=)[^&#\\s"'<>]+`, 'gi'), (_m, name) => name + mark('query')],
  // scheme://user:password@host
  ['credentials', /\b([a-z][a-z0-9+.-]*:\/\/)[^\/\s:@]+:[^\/\s@]+@/gi, (_m, scheme) => `${scheme}${mark('credentials')}@`],
  // The domain needs a dot and an alphabetic TLD, so "user@localhost" and "@scope/pkg" are kept.
  ['email', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g, () => mark('email')],
];

/** Builds the function the reporter applies to an error line before storing it. */
export function createRedactor(options: RedactOptions = {}): (text: string) => string {
  const rules: Rule[] = options.builtins === false ? [] : [...BUILTINS];
  (options.patterns ?? []).forEach((pattern, i) => {
    // Fail at startup: silently skipping a pattern would mean silently not redacting.
    if (!(pattern instanceof RegExp)) throw new TypeError(`@playnium/reporter: redact.patterns[${i}] must be a RegExp`);
    // A fresh global copy: replaces every match and never shares lastIndex with the caller.
    const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
    // An empty match (e.g. /x*/) would otherwise insert a marker between every character.
    rules.push(['custom', new RegExp(pattern.source, flags), (m) => (m === '' ? m : mark('custom'))]);
  });
  return (text) => {
    let out = text;
    for (const [, pattern, replace] of rules) out = out.replace(pattern, replace);
    return out;
  };
}
