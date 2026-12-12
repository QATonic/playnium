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

  append(run: RunRecord): void {
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify({ ...run, schema: HISTORY_SCHEMA }) + '\n', 'utf8');
  }

  /**
   * Read the last `limit` runs this version understands, oldest → newest. Skips a corrupt
   * line (a torn write) and, counting them in `skippedNewer`, lines with a newer schema.
   */
  read(limit = 30): RunRecord[] {
    this.skippedNewer = 0;
    if (!existsSync(this.file)) return [];
    const lines = readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
    const out: RunRecord[] = [];
    // Newest first, so skipped lines do not use up the limit.
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      let run: RunRecord;
      try { run = JSON.parse(lines[i]!) as RunRecord; } catch { continue; }
      if ((run.schema ?? 0) > HISTORY_SCHEMA) { this.skippedNewer++; continue; }
      out.push(run);
    }
    return out.reverse();
  }
}
