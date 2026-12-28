import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { lineStartsFromEnd, linesFromEnd, readFully } from './tail.js';
import { portableRun } from './testId.js';
import type { RunRecord } from './types.js';

/** Caps on the history file (M4-S07). 0 means no cap. */
export interface PruneOptions {
  maxRuns: number;
  maxBytes: number;
  /** Never keep fewer lines than this: the runs the reporter analyzes. */
  minRuns: number;
}
export interface PruneResult {
  runsBefore: number;
  runsAfter: number;
  bytesBefore: number;
  bytesAfter: number;
  /** The kept runs exceed a cap because `minRuns` asked for more. */
  overFloor: boolean;
}

/** A cap that is crossed is cut to this share of itself, so a full rewrite is rare. */
const HEADROOM = 0.9;
const COPY_CHUNK = 1024 * 1024;

/**
 * The shape of a history line, written into every line as `schema` (M4-S09). Raise it on any
 * change an older reader would misread, and teach `read` the older shapes. A line without the
 * field is schema 0: written before versioning, and the same shape as 1.
 */
export const HISTORY_SCHEMA = 1;

/**
 * The stored run with this `runId`, wherever the key sits in its line: the oldest one, should
 * the file hold several. Only the id is checked: the rest of the line may be anything.
 */
export function findRun(file: string, runId: string): RunRecord | undefined {
  if (!existsSync(file)) return undefined;
  const needle = JSON.stringify(runId);
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    // Cheap filter first; parse only lines that mention the id at all.
    if (!line.includes(needle)) continue;
    try {
      const run = JSON.parse(line) as RunRecord | null;
      if (run?.runId === runId) return portableRun(run);
    } catch { /* a torn line is not a run */ }
  }
  return undefined;
}

/**
 * Ids of the tests whose outcome or error signature is not the same in both runs, a test only
 * one of them has included (M4-S15). Durations and attempts may differ: a merge repeated from
 * the same blobs is the same run. Empty when a run has no usable test list: this is only for a
 * message, and a hand-edited line must not cost the report.
 */
export function differingTests(a: RunRecord, b: RunRecord): string[] {
  if (![a, b].every((run) => Array.isArray(run.tests) && run.tests.every((t) => t && typeof t === 'object'))) return [];
  const results = (run: RunRecord) => new Map(run.tests.map((t) => [`${t.repeatEachIndex ?? 0} ${t.id}`, { id: t.id, result: `${t.outcome} ${t.errorSignature ?? ''}` }]));
  const [x, y] = [results(a), results(b)];
  const ids = new Set<string>();
  for (const [key, { id, result }] of [...x, ...y]) if (x.get(key)?.result !== result || y.get(key)?.result !== result) ids.add(id);
  return [...ids];
}

/**
 * JSONL history, one line per run. Only appended to, with one exception: `prune` (M4-S07)
 * rewrites it, atomically, once it grows past its caps. Default location:
 * `.playnium/history.jsonl` relative to the config root.
 */
export class HistoryStore {
  /**
   * Lines the last `read()` skipped because a newer reporter wrote them (a history file
   * shared between versions, say through a CI cache). Corrupt lines are not counted here.
   */
  skippedNewer = 0;

  constructor(private readonly file: string) {}

  /**
   * Appends the run. With `once`, skips it if a line with the same `runId` is already there
   * (M4-S01: a merge step run again with the same `PLAYNIUM_RUN_ID`); only then is the file
   * read, since a generated id never repeats. Returns whether it appended.
   */
  append(run: RunRecord, { once = false }: { once?: boolean } = {}): boolean {
    if (once && findRun(this.file, run.runId)) return false;
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify({ ...run, schema: HISTORY_SCHEMA }) + '\n', 'utf8');
    return true;
  }

  /**
   * Read the last `limit` runs this version understands, oldest → newest (`limit` 0 or less:
   * all of them). Skips a corrupt line (a torn write) and, counting them in `skippedNewer`,
   * lines with a newer schema. Ids and files an older reporter wrote on Windows come back
   * with `/` (M4-S17); the file is not changed.
   */
  read(limit = 30): RunRecord[] {
    const max = limit > 0 ? limit : Infinity;
    this.skippedNewer = 0;
    const out: RunRecord[] = [];
    // Newest first, from the end of the file (M4-S07), so skipped lines do not use up the
    // limit and a long history is not read past what is needed.
    for (const line of linesFromEnd(this.file)) {
      if (out.length >= max) break;
      let run: RunRecord | null;
      try { run = JSON.parse(line.toString('utf8')) as RunRecord | null; } catch { continue; }
      if (!run || typeof run !== 'object') continue; // valid JSON, but not a run
      if ((run.schema ?? 0) > HISTORY_SCHEMA) { this.skippedNewer++; continue; }
      out.push(portableRun(run));
    }
    return out.reverse();
  }

  /**
   * M4-S07: once the file has more than `maxRuns` lines or more than `maxBytes` bytes, keep
   * the newest lines that fit in 90% of both caps (never fewer than `minRuns`, never none)
   * and drop the rest. Lines are kept byte for byte, newer-schema and torn ones included.
   * The kept bytes are copied to a temp file in the same folder, which is then renamed over
   * the history: a crash at any point leaves the old file or the new one. Returns null when
   * nothing was dropped.
   */
  prune({ maxRuns, maxBytes, minRuns }: PruneOptions): PruneResult | null {
    if (maxRuns <= 0 && maxBytes <= 0) return null;
    let size: number;
    try { size = statSync(this.file).size; } catch { return null; }
    if (size === 0) return null;
    const starts: number[] = []; // line start offsets, newest first
    const it = lineStartsFromEnd(this.file);
    try {
      const more = () => { const r = it.next(); if (r.done) return false; starts.push(r.value); return true; };
      // Is a cap crossed? The size is known; counting runs means scanning back maxRuns + 1
      // newlines, which under the cap is the whole file, so it is skipped when the size decides.
      const overBytes = maxBytes > 0 && size > maxBytes;
      if (maxRuns > 0 && !overBytes) while (starts.length <= maxRuns && more());
      const overRuns = maxRuns > 0 && starts.length > maxRuns;
      if (!overRuns && !overBytes) return null;

      const runCap = maxRuns > 0 ? Math.floor(maxRuns * HEADROOM) : Infinity;
      const byteCap = maxBytes > 0 ? Math.floor(maxBytes * HEADROOM) : Infinity;
      let fit = 0; // the newest `fit` lines are within both caps
      while ((fit < starts.length || more()) && fit + 1 <= runCap && size - starts[fit]! <= byteCap) fit++;
      let keep = Math.max(fit, minRuns, 1);
      while (starts.length < keep && more());
      keep = Math.min(keep, starts.length);
      // All lines fit: nothing to drop (only possible when the floor or one huge line keeps them).
      if (starts.length === keep && !more()) return null;
      while (more()); // count the rest, for the log
      const cut = starts[keep - 1]!;
      this.rewrite(cut, size);
      return { runsBefore: starts.length, runsAfter: keep, bytesBefore: size, bytesAfter: size - cut, overFloor: keep > fit };
    } finally {
      it.return(undefined);
    }
  }

  /** Replaces the file with its bytes from `from` to `to`, through a temp file and a rename. */
  private rewrite(from: number, to: number): void {
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      rmSync(tmp, { force: true });
      const src = openSync(this.file, 'r');
      try {
        // 'wx': never write through something already at that path (a planted link).
        const dst = openSync(tmp, 'wx');
        try {
          const buf = Buffer.allocUnsafe(Math.min(COPY_CHUNK, to - from));
          for (let pos = from; pos < to; ) {
            const n = Math.min(buf.length, to - pos);
            readFully(src, buf, n, pos);
            for (let w = 0; w < n; ) w += writeSync(dst, buf, w, n - w);
            pos += n;
          }
          // On disk before the rename: without it a power loss can leave the new name on an
          // empty or partial file on some filesystems. A killed process needs no fsync.
          fsyncSync(dst);
        } finally {
          closeSync(dst);
        }
      } finally {
        closeSync(src);
      }
      renameSync(tmp, this.file);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
}
