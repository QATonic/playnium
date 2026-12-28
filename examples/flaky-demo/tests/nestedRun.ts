// Shared by the naive and playnium specs. Not a spec file: no project's testMatch picks it up.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// A one-off Playwright run in a fresh folder inside the demo (so imports resolve), against
// this run's server. Returns its exit code and output; the caller removes `dir`.
export async function nestedRun(testInfo: { config: { configFile?: string } }, baseURL: string | undefined, spec: string, env: NodeJS.ProcessEnv = {}, opts: { playniumReport?: boolean | Record<string, unknown>; files?: Record<string, string>; /** More `defineConfig` fields, as source. */ config?: string; /** More CLI arguments. */ args?: string[] } = {}) {
  const demo = dirname(testInfo.config.configFile!);
  const dir = mkdtempSync(join(demo, '.tmp-nested-'));
  try {
    writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: '.', outputDir: 'nested-results', workers: 1, timeout: 120000, reporter: [['line'], ['json', { outputFile: 'report.json' }]${opts.playniumReport ? `, ['@playnium/reporter', ${JSON.stringify({ stdout: false, ...(typeof opts.playniumReport === 'object' ? opts.playniumReport : {}) })}]` : ''}], use: { baseURL: ${JSON.stringify(baseURL)} }, ${opts.config ?? ''} });
`);
    writeFileSync(join(dir, 'nested.spec.ts'), spec);
    // Extra files next to the nested config, e.g. `.playnium/quarantine.json` (M4-S02).
    for (const [name, text] of Object.entries(opts.files ?? {})) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  // Set by the outer runner for this worker, or debug switches that would make the
  // nested run wait for a human. GITHUB_STEP_SUMMARY: in CI, the nested run's Playnium reporter
  // would add its own block to the job summary, so it is only set when the caller asks for it.
  for (const key of ['TEST_WORKER_INDEX', 'TEST_PARALLEL_INDEX', 'PLAYWRIGHT_TEST_BASE_URL', 'PWDEBUG', 'GITHUB_STEP_SUMMARY']) if (!(key in env)) delete childEnv[key];
  const cli = join(demo, 'node_modules', '@playwright', 'test', 'cli.js');
  const result = await new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = execFile(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts'), ...(opts.args ?? [])], { cwd: dir, env: childEnv, timeout: 240_000, killSignal: 'SIGKILL' }, (_error, stdout, stderr) => resolve({ code: child.exitCode, output: stdout + stderr }));
  });
  return { ...result, dir };
}
