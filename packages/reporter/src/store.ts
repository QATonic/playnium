import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RunRecord } from './types.js';

/**
 * Append-only JSONL history. One line per run. Never rewritten.
 * Default location: `.playnium/history.jsonl` relative to the config root.
 */
export class HistoryStore {
  constructor(private readonly file: string) {}

  append(run: RunRecord): void {
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify(run) + '\n', 'utf8');
  }

  /** Read the last `limit` runs, oldest → newest. Tolerates a corrupt tail line. */
  read(limit = 30): RunRecord[] {
    if (!existsSync(this.file)) return [];
    const lines = readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
    const out: RunRecord[] = [];
    for (const line of lines.slice(-limit)) {
      try { out.push(JSON.parse(line) as RunRecord); } catch { /* skip corrupt line */ }
    }
    return out;
  }
}
