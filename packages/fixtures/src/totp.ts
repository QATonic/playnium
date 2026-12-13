import { createHmac } from 'node:crypto';

export interface TotpOptions {
  /** Code length, 6 to 8 (RFC 6238). Default 6. */
  digits?: number;
  /** Seconds per code. Default 30. */
  period?: number;
  /** HMAC hash. Default `'sha1'`, which most authenticator apps use. */
  algorithm?: 'sha1' | 'sha256' | 'sha512';
}

/**
 * The current RFC 6238 time-based one-time password for a base32 secret (the `secret=`
 * value of an `otpauth://` link), for a `login` function that signs in to a 2FA account:
 *
 *   login: async ({ request }) => {
 *     await request.post('/api/login', { data: { user, password, code: totp(process.env.E2E_TOTP_SECRET!) } });
 *   }
 *
 * The secret is the caller's: this function reads no environment variable, and an error
 * never contains it.
 */
export function totp(secret: string, options: TotpOptions = {}): string {
  return totpAt(secret, Date.now() / 1000, options);
}

/** `totp` at a given Unix time in seconds: the testable core. */
export function totpAt(secret: string, unixSeconds: number, options: TotpOptions = {}): string {
  // An unset environment variable passed through (`process.env.X!`) arrives as undefined.
  if (typeof secret !== 'string') throw new Error(`[playnium] totp: the secret must be a string, got ${secret === null ? 'null' : typeof secret}`);
  const { digits = 6, period = 30, algorithm = 'sha1' } = options ?? {};
  if (!Number.isInteger(digits) || digits < 6 || digits > 8) throw new Error(`[playnium] totp: digits must be 6, 7 or 8, got ${digits}`);
  if (!Number.isInteger(period) || period < 1) throw new Error(`[playnium] totp: period must be a positive integer, got ${period}`);
  if (!['sha1', 'sha256', 'sha512'].includes(algorithm)) throw new Error(`[playnium] totp: algorithm must be sha1, sha256 or sha512`);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(unixSeconds / period)));
  const mac = createHmac(algorithm, base32Decode(secret)).update(counter).digest();
  // Dynamic truncation (RFC 4226 §5.3): 31 bits from the offset in the last nibble.
  const offset = mac[mac.length - 1]! & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(code).padStart(digits, '0');
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * RFC 4648 base32, case-insensitive, with or without `=` padding; spaces and dashes (as
 * apps print secrets in groups) are ignored. The error never quotes the secret.
 */
export function base32Decode(secret: string): Buffer {
  const trimmed = secret.replace(/[\s-]/g, '').replace(/=+$/, '');
  if (trimmed.length === 0) throw new Error('[playnium] totp: the secret is empty');
  // Checked before upper-casing: 'ı'.toUpperCase() is 'I', which would slip through.
  if (!/^[A-Za-z2-7]+$/.test(trimmed)) throw new Error('[playnium] totp: the secret is not base32 (A-Z, 2-7)');
  // 1, 3 or 6 characters past a multiple of 8 cannot come from any byte string: the secret
  // was cut or mistyped, which would otherwise surface as a 401 from the app.
  if ([1, 3, 6].includes(trimmed.length % 8)) throw new Error('[playnium] totp: the secret has an impossible base32 length (cut or mistyped?)');
  const clean = trimmed.toUpperCase();
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index < 0) throw new Error('[playnium] totp: the secret is not base32 (A-Z, 2-7)');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}
