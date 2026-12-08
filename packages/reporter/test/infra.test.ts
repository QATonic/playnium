import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isInfraFailure } from '../src/infra.js';

// M4-S08: failures of the environment, not of the app or the test. Each rule has a pair:
// the infrastructure message it catches, and a look-alike app failure it must not.

test('browser launch failures are infra', () => {
  assert.equal(isInfraFailure("Error: browserType.launch: Failed to launch chromium because executable doesn't exist at D:\\playnium\\.no-browser\\chrome.exe"), true);
  assert.equal(isInfraFailure('browserType.launch: Target page, context or browser has been closed'), true);
  assert.equal(isInfraFailure('Error: browserType.launchPersistentContext: Failed to launch the browser process!'), true);
  // Not a launch: the test closed its own page, then used it.
  assert.equal(isInfraFailure('Error: locator.click: Target page, context or browser has been closed'), false);
});

test('an unreachable remote browser is infra', () => {
  assert.equal(isInfraFailure('Error: browserType.connect: WebSocket error: connect ECONNREFUSED 127.0.0.1:3000'), true);
  assert.equal(isInfraFailure('Error: browserType.connectOverCDP: Timeout 30000ms exceeded.'), true);
  // The page under test refusing a connection is the app's failure.
  assert.equal(isInfraFailure('Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/'), false);
});

test('a missing executable is infra', () => {
  assert.equal(isInfraFailure("Executable doesn't exist at /ms-playwright/chromium-1234/chrome-linux/chrome"), true);
  // An app message that merely mentions a missing file is not.
  assert.equal(isInfraFailure("Error: expect(received).toBe(expected) // file doesn't exist at /tmp/report.pdf"), false);
  assert.equal(isInfraFailure("Error: ENOENT: no such file or directory, open '/tmp/executable.json'"), false);
});

test('webServer start failures are infra', () => {
  assert.equal(isInfraFailure('Error: Timed out waiting 60000ms from config.webServer.'), true);
  assert.equal(isInfraFailure('Process from config.webServer was not able to start. Exit code: 1'), true);
  assert.equal(isInfraFailure('Process from config.webServer exited early.'), true);
  // The app's own server timing out a request is a test failure.
  assert.equal(isInfraFailure('Error: apiRequestContext.get: Timed out waiting 30000ms from server'), false);
  // The app's server going away mid-run is not the runner failing to start it.
  assert.equal(isInfraFailure('Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/'), false);
  assert.equal(isInfraFailure('Error: expect(received).toContain(expected) // "Process from config was not able to start"'), false);
});

test('a crashed worker process is infra', () => {
  assert.equal(isInfraFailure('Error: worker process exited unexpectedly (code=1, signal=null)'), true);
  assert.equal(isInfraFailure('Error: expect(locator).toHaveText(expected) failed: "process exited unexpectedly"'), false);
});

test('an app TimeoutError is not infra', () => {
  assert.equal(isInfraFailure('TimeoutError: page.goto: Timeout 3000ms exceeded.'), false);
  assert.equal(isInfraFailure('TimeoutError: locator.click: Timeout 5000ms exceeded.'), false);
  assert.equal(isInfraFailure('Test timeout of 30000ms exceeded.'), false);
});
