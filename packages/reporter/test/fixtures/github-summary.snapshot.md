### Playnium

**Run failed: 4 tests failed**

**4 passed · 4 failed · 2 flaky · 0 skipped** · 5 flaky in history

`main` @ `abcdef12` · 3 runs in history

#### Failure clusters (3)

| failures | error | locator |
|---:|---|---|
| 2 | `Error: expect(locator).toBeVisible() failed` | `getByRole('button', { name: 'Pay' })` |
| 1 | `Error: expect(locator).toHaveText(expected) failed` | `getByTestId('total')` |
| 1 | `Error: POST /api/orders returned 500 \| retry later` |  |

#### Flaky tests, last 3 runs (5)

| score | test | trend |
|---:|---|---|
| 67% | removes an item <sub>tests/checkout.spec.ts · chromium</sub> | `~✓~` |
| 67% | pays by card <sub>tests/checkout.spec.ts · chromium</sub> | `~✓~` |
| 33% | adds a coupon <sub>tests/checkout.spec.ts · chromium</sub> | `✓~✓` |
| 33% | changes the quantity <sub>tests/checkout.spec.ts · chromium</sub> | `✓~✓` |
| 33% | pays by invoice <sub>tests/checkout.spec.ts · chromium</sub> | `✓~✓` |

[Full Playnium report](<https://github.com/acme/shop/actions/runs/42>)
