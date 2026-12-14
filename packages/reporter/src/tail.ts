import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

/**
 * Reading a file from its end (M4-S07): `onEnd` needs the last few runs of a history that can
 * be tens of megabytes, so it reads backwards in chunks and stops early. Lines are split on the
 * byte 0x0A and decoded whole, so a multi-byte character across a chunk edge stays intact.
 */

/**
 * The file's non-empty lines, newest first, as Buffers without their newline. Reads chunks of
 * `firstChunk` bytes, doubling up to `maxChunk`, so a short read stays short and a long one
 * takes few calls. Stopping the iteration closes the file. A missing file yields nothing.
 */
export function* linesFromEnd(file: string, firstChunk = 64 * 1024, maxChunk = 8 * 1024 * 1024): Generator<Buffer> {
  let fd: number;
  try { fd = openSync(file, 'r'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
  try {
    let pos = fstatSync(fd).size;
    let chunk = firstChunk;
    // Bytes after the earliest newline seen so far: the end of a line whose start is not read yet.
    let carry = Buffer.alloc(0);
    while (pos > 0) {
      const n = Math.min(chunk, pos);
      pos -= n;
      const buf = Buffer.allocUnsafe(n + carry.length);
      readFully(fd, buf, n, pos);
      carry.copy(buf, n);
      let end = buf.length;
      for (let i = buf.lastIndexOf(0x0a, end - 1); i >= 0; i = i > 0 ? buf.lastIndexOf(0x0a, i - 1) : -1) {
        if (i + 1 < end) yield buf.subarray(i + 1, end);
        end = i;
      }
      carry = buf.subarray(0, end);
      chunk = Math.min(chunk * 2, maxChunk);
    }
    if (carry.length) yield carry;
  } finally {
    closeSync(fd);
  }
}

/**
 * The byte offset where each non-empty line starts, newest first. Only counts newlines, so
 * nothing is decoded or kept: this is how pruning finds where to cut.
 */
export function* lineStartsFromEnd(file: string, chunk = 1024 * 1024): Generator<number> {
  let fd: number;
  try { fd = openSync(file, 'r'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
  try {
    let pos = fstatSync(fd).size;
    let lineEnd = pos; // exclusive end of the current line's text
    const buf = Buffer.allocUnsafe(Math.min(chunk, Math.max(pos, 1)));
    while (pos > 0) {
      const n = Math.min(buf.length, pos);
      pos -= n;
      readFully(fd, buf, n, pos);
      for (let i = buf.lastIndexOf(0x0a, n - 1); i >= 0; i = i > 0 ? buf.lastIndexOf(0x0a, i - 1) : -1) {
        const start = pos + i + 1;
        if (start < lineEnd) yield start;
        lineEnd = pos + i;
      }
    }
    if (lineEnd > 0) yield 0;
  } finally {
    closeSync(fd);
  }
}

/** `readSync` may return fewer bytes than asked; loop until `n` bytes from `position` are in. */
export function readFully(fd: number, buf: Buffer, n: number, position: number): void {
  let got = 0;
  while (got < n) {
    const r = readSync(fd, buf, got, n - got, position + got);
    if (r === 0) throw new Error('history file shrank while it was read');
    got += r;
  }
}
