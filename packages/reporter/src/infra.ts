/**
 * Infrastructure failures: the environment failed, not the app or the test. They say
 * nothing about flakiness, so analysis skips them (M4-S08). Matched on the first error line
 * after redaction. Every rule has a pair test in `test/infra.test.ts`: the message it
 * catches, and a look-alike app failure it must not.
 */
const INFRA_RULES: RegExp[] = [
  // Any failure inside a browser launch: missing build, missing system libraries, a crash at
  // start-up. Only the launch call: the same words from `locator.click:` are a test bug.
  /\bbrowserType\.launch(?:PersistentContext|Server)?:/,
  // The same for a remote browser (`use.connectOptions`, a grid, CDP): it is unreachable.
  /\bbrowserType\.connect(?:OverCDP)?:/,
  /\bExecutable doesn't exist at\b/,
  // Raised by the runner before any test runs, so no test record carries them today; kept so
  // the rule set is complete if a future runner attributes them to tests.
  /\bTimed out waiting \d+ms from config\.webServer\b/,
  /\bProcess from config\.webServer (?:was not able to start|exited early)\b/,
  /^(?:Error:\s*)?worker process exited unexpectedly\b/i,
];

export function isInfraFailure(firstLine: string): boolean {
  return INFRA_RULES.some((re) => re.test(firstLine));
}
