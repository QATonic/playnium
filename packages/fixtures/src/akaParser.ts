import type { Locator, Page } from '@playwright/test';

/**
 * Parser for the `aka` locator chains Playwright prints in strict-mode errors.
 *
 * Why: those chains contain accessible names taken from the page under test, so
 * they are untrusted input. Evaluating them as code (even behind an allowlist
 * regex) is a code-execution surface in the test process (docs/security.md, T-2).
 * Instead we parse the text into data — `{ method, args }` steps built only from
 * literals — and call the matching Locator methods ourselves. Anything outside
 * this grammar is rejected, never interpreted.
 *
 *   chain  := call ('.' call)*
 *   call   := method '(' (value (',' value)*)? ')'
 *   value  := string | regex | number | boolean | object
 *   object := '{' (key ':' (string | regex | number | boolean)) (',' ...)* '}'
 */

export type AkaLiteral = string | number | boolean | RegExp;
export type AkaOptions = { [key: string]: AkaLiteral };
export type AkaArg = AkaLiteral | AkaOptions;

export type AkaMethod =
  | 'getByRole' | 'getByText' | 'getByLabel' | 'getByPlaceholder' | 'getByTestId'
  | 'getByTitle' | 'getByAltText' | 'locator' | 'filter' | 'first' | 'last' | 'nth';

export interface AkaStep {
  method: AkaMethod;
  args: AkaArg[];
}

/** Longer than any chain Playwright prints; bounds the work done on hostile input. */
const MAX_LENGTH = 2000;

type Kind = 'string' | 'regex' | 'number' | 'boolean';
const TEXT: Kind[] = ['string', 'regex'];
const EXACT = { exact: ['boolean'] } satisfies Record<string, Kind[]>;

/** Per-method signature: positional literal kinds, then the option keys an optional trailing object may carry. */
const SIGNATURES: Record<AkaMethod, { positional: Kind[][]; options?: Record<string, Kind[]>; optionsRequired?: boolean }> = {
  getByRole: {
    positional: [['string']],
    options: {
      name: TEXT, exact: ['boolean'], checked: ['boolean'], disabled: ['boolean'], expanded: ['boolean'],
      includeHidden: ['boolean'], level: ['number'], pressed: ['boolean'], selected: ['boolean'],
    },
  },
  getByText: { positional: [TEXT], options: EXACT },
  getByLabel: { positional: [TEXT], options: EXACT },
  getByPlaceholder: { positional: [TEXT], options: EXACT },
  getByTitle: { positional: [TEXT], options: EXACT },
  getByAltText: { positional: [TEXT], options: EXACT },
  getByTestId: { positional: [TEXT] },
  locator: { positional: [['string']], options: { hasText: TEXT, hasNotText: TEXT } },
  filter: { positional: [], options: { hasText: TEXT, hasNotText: TEXT, visible: ['boolean'] }, optionsRequired: true },
  first: { positional: [] },
  last: { positional: [] },
  nth: { positional: [['number']] },
};

/** These exist on Locator but not on Page, so a chain cannot start with them. */
const LOCATOR_ONLY = new Set<AkaMethod>(['filter', 'first', 'last', 'nth']);

const isMethod = (name: string): name is AkaMethod => Object.prototype.hasOwnProperty.call(SIGNATURES, name);

const kindOf = (v: AkaLiteral): Kind =>
  v instanceof RegExp ? 'regex' : (typeof v as 'string' | 'number' | 'boolean');

const isOptions = (v: AkaArg): v is AkaOptions => typeof v === 'object' && !(v instanceof RegExp);

class Reject extends Error {}

class Reader {
  private i = 0;
  constructor(private readonly src: string) {}

  private fail(): never { throw new Reject(); }
  private peek(): string { return this.src[this.i] ?? ''; }
  done(): boolean { return this.i >= this.src.length; }

  ws(): void { while (this.peek() === ' ' || this.peek() === '\t') this.i++; }

  eat(ch: string): boolean {
    this.ws();
    if (this.peek() !== ch) return false;
    this.i++;
    return true;
  }

  expect(ch: string): void { if (!this.eat(ch)) this.fail(); }

  ident(): string {
    this.ws();
    const m = /^[A-Za-z_$][\w$]*/.exec(this.src.slice(this.i));
    if (!m) this.fail();
    this.i += m[0].length;
    return m[0];
  }

  private string(quote: string): string {
    this.i++; // opening quote
    let out = '';
    for (;;) {
      const ch = this.peek();
      if (ch === '' || ch === '\n' || ch === '\r') this.fail();
      this.i++;
      if (ch === quote) return out;
      if (ch !== '\\') { out += ch; continue; }
      const esc = this.peek();
      this.i++;
      if (esc === 'n') out += '\n';
      else if (esc === 't') out += '\t';
      else if (esc === 'r') out += '\r';
      // Playwright quotes names with JSON.stringify, which also emits \b and \f.
      else if (esc === 'b') out += '\b';
      else if (esc === 'f') out += '\f';
      else if (esc === 'u') {
        const hex = this.src.slice(this.i, this.i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail();
        out += String.fromCharCode(parseInt(hex, 16));
        this.i += 4;
      } else if (esc === '\\' || esc === "'" || esc === '"') out += esc;
      else this.fail();
    }
  }

  private regex(): RegExp {
    this.i++; // opening slash
    let source = '';
    let inClass = false;
    for (;;) {
      const ch = this.peek();
      if (ch === '' || ch === '\n' || ch === '\r') this.fail();
      this.i++;
      if (ch === '\\') {
        const next = this.peek();
        if (next === '' || next === '\n' || next === '\r') this.fail();
        source += ch + next;
        this.i++;
        continue;
      }
      if (ch === '[') inClass = true;
      else if (ch === ']') inClass = false;
      else if (ch === '/' && !inClass) break;
      source += ch;
    }
    const flags = /^[dgimsuvy]*/.exec(this.src.slice(this.i))![0];
    this.i += flags.length;
    if (!source) this.fail();
    try { return new RegExp(source, flags); } catch { return this.fail(); }
  }

  literal(): AkaLiteral {
    this.ws();
    const ch = this.peek();
    if (ch === "'" || ch === '"') return this.string(ch);
    if (ch === '/') return this.regex();
    const rest = this.src.slice(this.i);
    // Indexes and heading levels only: plain non-negative integers that survive Number().
    const num = /^(?:0|[1-9]\d*)(?![\w.$])/.exec(rest);
    if (num) {
      const n = Number(num[0]);
      if (!Number.isSafeInteger(n)) this.fail();
      this.i += num[0].length;
      return n;
    }
    const bool = /^(true|false)(?![\w$])/.exec(rest);
    if (bool) { this.i += bool[0].length; return bool[1] === 'true'; }
    return this.fail();
  }

  private options(): AkaOptions {
    this.i++; // opening brace
    // Null prototype: a parsed key can never reach Object.prototype, whatever it is named.
    const out: AkaOptions = Object.create(null) as AkaOptions;
    if (this.eat('}')) return out;
    do {
      const key = this.ident();
      if (key in out) this.fail();
      this.expect(':');
      out[key] = this.literal();
    } while (this.eat(','));
    this.expect('}');
    return out;
  }

  value(): AkaArg {
    this.ws();
    return this.peek() === '{' ? this.options() : this.literal();
  }
}

function checkCall(method: AkaMethod, args: AkaArg[]): boolean {
  const sig = SIGNATURES[method];
  const positional = args.slice(0, sig.positional.length);
  const rest = args.slice(sig.positional.length);
  if (positional.length !== sig.positional.length) return false;
  for (const [i, arg] of positional.entries()) {
    if (isOptions(arg) || !sig.positional[i]!.includes(kindOf(arg))) return false;
  }
  if (rest.length === 0) return !sig.optionsRequired;
  const opts = rest[0]!;
  if (rest.length > 1 || !sig.options || !isOptions(opts)) return false;
  for (const key of Object.keys(opts)) {
    const allowed = Object.prototype.hasOwnProperty.call(sig.options, key) ? sig.options[key] : undefined;
    if (!allowed || !allowed.includes(kindOf(opts[key]!))) return false;
  }
  return true;
}

/** Parse an `aka` chain into steps. Returns null for anything outside the supported grammar. */
export function parseAkaChain(aka: string): AkaStep[] | null {
  if (aka.length === 0 || aka.length > MAX_LENGTH) return null;
  const r = new Reader(aka);
  const steps: AkaStep[] = [];
  try {
    do {
      const name = r.ident();
      if (!isMethod(name)) return null;
      r.expect('(');
      const args: AkaArg[] = [];
      if (!r.eat(')')) {
        do args.push(r.value()); while (r.eat(','));
        r.expect(')');
      }
      if (!checkCall(name, args)) return null;
      // Hand callers plain objects; the null-prototype object was only needed while parsing.
      steps.push({ method: name, args: args.map((a) => (isOptions(a) ? { ...a } : a)) });
    } while (r.eat('.'));
    r.ws();
    if (!r.done()) return null;
  } catch (e) {
    if (e instanceof Reject) return null;
    throw e;
  }
  if (LOCATOR_ONLY.has(steps[0]!.method)) return null;
  return steps;
}

/** Build the Locator a parsed chain describes by calling the public Locator methods directly. */
export function applyAkaChain(page: Page, steps: AkaStep[]): Locator {
  let target: Page | Locator = page;
  for (const { method, args } of steps) {
    const [a, b] = args as [never, never];
    switch (method) {
      case 'getByRole': target = target.getByRole(a, b); break;
      case 'getByText': target = target.getByText(a, b); break;
      case 'getByLabel': target = target.getByLabel(a, b); break;
      case 'getByPlaceholder': target = target.getByPlaceholder(a, b); break;
      case 'getByTitle': target = target.getByTitle(a, b); break;
      case 'getByAltText': target = target.getByAltText(a, b); break;
      case 'getByTestId': target = target.getByTestId(a); break;
      case 'locator': target = target.locator(a, b); break;
      // parseAkaChain guarantees a Locator-only method never comes first.
      case 'filter': target = (target as Locator).filter(a); break;
      case 'first': target = (target as Locator).first(); break;
      case 'last': target = (target as Locator).last(); break;
      case 'nth': target = (target as Locator).nth(a); break;
    }
  }
  return target as Locator;
}
