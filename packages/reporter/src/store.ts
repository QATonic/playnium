import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RunRecord } from './types.js';

/**
 * The shape of a history line, written into every line as `schema` (M4-S09). Raise it on any
 * change an older reader would misread, and teach `read` the older shapes. A line without the
 * field is schema 0: written before versioning, and the same shape as 1.
 */
export const HISTORY_SCHEMA = 1;

/**
 * Append-only JSONL history. One line per run. Never rewritten.
 * Default location: `.playnium/history.jsonl` relative to the config root.
 */
export class HistoryStore {
  /**
   * Lines the last `read()` skipped because a newer reporter wrote them (a history file
   * shared between versions, say through a CI cache). Corrupt lines are not counted here.
   */
  skippedNewer = 0;

  constructor(private readonly file: string) {}

  /**
   * Appends the run, unless a line with the same `runId` is already there (M4-S01: a merge
   * step re-run with the same `PLAYNIUM_RUN_ID`). Returns whether it appended. Generated run
   * ids never repeat, so only a named run can be skipped.
   */
  append(run: RunRecord): boolean {
    if (this.has(run.runId)) return false;
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify({ ...run, schema: HISTORY_SCHEMA }) + '\n', 'utf8');
    return true;
  }

  /** True if a line's `runId` field (its first key, as every writer puts it) is this id. */
  private has(runId: string): boolean {
    if (!existsSync(this.file)) return false;
    const head = '{"runId":' + JSON.stringify(runId) + ',';
    return readFileSync(this.file, 'utf8').split('\n').some((line) => line.startsWith(head));
  }

  /**
   * Read the last `limit` runs this version understands, oldest → newest (`limit` 0 or less:
   * all of them). Skips a corrupt line (a torn write) and, counting them in `skippedNewer`,
   * lines with a newer schema.
   */
  read(limit = 30): RunRecord[] {
    const max = limit > 0 ? limit : Infinity;
    this.skippedNewer = 0;
    if (!existsSync(this.file)) return [];
    const lines = readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
    const out: RunRecord[] = [];
    // Newest first, so skipped lines do not use up the limit.
    for (let i = lines.length - 1; i >= 0 && out.length < max; i--) {
      let run: RunRecord | null;
      try { run = JSON.parse(lines[i]!) as RunRecord | null; } catch { continue; }
      if (!run || typeof run !== 'object') continue; // valid JSON, but not a run
      if ((run.schema ?? 0) > HISTORY_SCHEMA) { this.skippedNewer++; continue; }
      out.push(run);
    }
    return out.reverse();
  }
}
