// Prints the `aka` locator chains Playwright emits in strict-mode errors, one per line.
// Source of the REAL fixtures in packages/fixtures/test/akaParser.test.ts: re-run this
// after a Playwright upgrade to see whether the printed chain shapes changed.
//
//   node scripts/harvest-aka.mjs        (from examples/flaky-demo; not part of the gate)
import { chromium } from '@playwright/test';

// Every element shares class "dup", so `.dup` is ambiguous and Playwright has to print
// a distinguishing locator for each candidate (it lists at most 10 per error).
const pages = [
  `<button class=dup data-testid="submit-btn">A</button>
   <input class=dup placeholder="Search…">
   <img class=dup alt="Logo" src="data:,">
   <span class=dup title="Close">x</span>
   <label>Email<input class=dup></label>
   <p class=dup>It's "done"</p>
   <a class=dup href="#">Home</a>
   <h2 class=dup>Title</h2>`,
  `<div class=dup>Save</div><div class=dup>Save</div><div class=dup>Save</div>
   <ul><li class=dup></li><li class=dup></li></ul>
   <section id="main"><span class=dup>Saved items</span></section>
   <div><div class=dup>Save all</div></div>
   <button class=dup>Don't</button><button class=dup>Say "hi"</button>
   <input class=dup type=checkbox aria-label="Agree">`,
  `<nav aria-label="Toolbar"><button class=dup>Save</button></nav>
   <nav aria-label="Mobile toolbar"><button class=dup>Save</button></nav>
   <form id="f1"><button class=dup>Go</button></form><form id="f2"><button class=dup>Go</button></form>
   <table><tr><td class=dup>1</td><td class=dup>1</td></tr></table>
   <div data-testid="card"><a class=dup href="#">More</a></div><div data-testid="card"><a class=dup href="#">More</a></div>`,
];

const browser = await chromium.launch();
const page = await browser.newPage();
const seen = new Set();
for (const html of pages) {
  await page.setContent(html);
  try {
    await page.locator('.dup').click({ timeout: 1000 });
  } catch (e) {
    for (const m of String(e.message).matchAll(/aka (.+?)\s*$/gm)) seen.add(m[1]);
  }
}
await browser.close();
console.log([...seen].join('\n'));
