/**
 * Error-signature normalization.
 *
 * Two failures are "the same failure" when they differ only in volatile detail:
 * timings, ids, pixel coordinates, file paths, element counts, attempt numbers.
 * We strip those so clustering groups the strict-mode violation on `getByRole('button')`
 * across 40 tests even though each prints a different bounding box.
 */

const RULES: Array<[RegExp, string]> = [
  [/\r?\n[\s\S]*$/, ''],                                  // first line only
  [/Error:\s*/g, ''],
  [/\b\d+(\.\d+)?\s?(ms|s|px)\b/g, '<n>'],               // durations, pixels
  [/\b0x[0-9a-f]+\b/gi, '<hex>'],
  [/\b[0-9a-f]{8,}\b/gi, '<id>'],
  [/\b\d{3,}\b/g, '<n>'],                                 // long numbers (ports, ids)
  [/(\/[\w.-]+){2,}/g, '<path>'],                         // unix paths
  [/[A-Z]:\\[^\s]+/g, '<path>'],                          // windows paths
  [/resolved to \d+ elements/g, 'resolved to <n> elements'],
  [/attempt #?\d+/gi, 'attempt <n>'],
  [/\s+/g, ' '],
];

export function errorSignature(message: string): string {
  let s = message.trim();
  for (const [re, rep] of RULES) s = s.replace(re, rep);
  return s.trim().slice(0, 240);
}

export function errorHead(message: string): string {
  return message.trim().split(/\r?\n/)[0]?.slice(0, 200) ?? '';
}
