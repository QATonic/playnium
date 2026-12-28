import type { RunRecord } from './types.js';

/**
 * A test id is `project::file::title`. Until 0.2.0 the file part had the separator of the
 * machine that ran the test, so one test had two ids, `tests\a.spec.ts` on Windows and
 * `tests/a.spec.ts` elsewhere (M4-S17). It is `/` everywhere now, and ids stored in the old
 * form are read as the new one.
 *
 * Every backslash is replaced, not only `path.sep`: whether a stored id came from Windows
 * cannot be told from the id, and a Linux file with a backslash in its name must get the same
 * id when it is written and when it is read back.
 */
export const portablePath = (path: string) => path.replaceAll('\\', '/');

/** What Playwright can load as a test file: finds the file part when a name around it has `::` too. */
const TEST_FILE = /\.[cm]?[jt]sx?$/;

/** The id with `/` in its file part. A backslash in the project name or the title stays. */
export function portableId(id: string): string {
  if (!id.includes('\\')) return id;
  const parts = id.split('::');
  const file = parts.length === 3 ? 1 : parts.findIndex((part, i) => i > 0 && i < parts.length - 1 && TEST_FILE.test(part));
  if (file < 1) return id;
  parts[file] = portablePath(parts[file]!);
  return parts.join('::');
}

/**
 * Makes the ids and files of a run just parsed from history portable, in place. A record says
 * what its project and file are, so nothing is guessed. Anything that is not a record is left
 * alone: a hand-edited line must not cost the report.
 */
export function portableRun(run: RunRecord): RunRecord {
  if (!Array.isArray(run.tests)) return run;
  for (const t of run.tests) {
    if (typeof t?.file !== 'string' || typeof t.id !== 'string' || !t.file.includes('\\')) continue;
    const prefix = `${t.project}::${t.file}::`;
    const file = portablePath(t.file);
    if (t.id.startsWith(prefix)) t.id = `${t.project}::${file}::${t.id.slice(prefix.length)}`;
    t.file = file;
  }
  return run;
}
