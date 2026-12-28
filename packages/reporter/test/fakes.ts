import type { Decision } from '../src/decision.js';

// Not a real token: header and payload are base64url of small JSON objects, signature is filler.
export const FAKE_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJwbGF5bml1bS10ZXN0In0.c2lnbmF0dXJlLWZpbGxlci0xMjM0NQ';

/** For renderer tests that are not about the run's decision (M4-S13). */
export const PASSED: Decision = { inputStatus: 'passed', effectiveStatus: 'passed', reasons: [], counts: {}, flaky: 0, noTestRan: false, override: undefined };
