// NEXT_PUBLIC_BUILD_ENV=preview npm run build && node scripts/preview-sample.mjs
// Serve only built assets in memory through Playwright. Never submit analytics.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const origin = 'https://preview.invalid';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(10000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = resolve('dist', '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
    if (url.origin !== origin || !file.startsWith(resolve('dist') + sep) || url.pathname.startsWith('/api/')) return route.abort();
    return route.fulfill({ path: file }).catch(() => route.abort());
  });
  await page.goto(origin, { waitUntil: 'networkidle' });
  // Selling is on: the header must carry the sign-in control on every page.
  // The checkout links live on /pricing/, which this home-page pass does not load.
  assert.ok((await page.locator('[data-shipsite-google-login]').count()) >= 1, 'header must carry the Sign in with Google control');
  const result = page.locator('[data-tool-output]').first();
  assert.equal(await result.isVisible(), false);
  await page.getByRole('button', { name: /try a sample/i }).first().click();
  await result.waitFor();
  assert.ok((await result.innerText()).trim());
  const download = page.waitForEvent('download');
  await page.locator('[data-export=pdf]').click();
  const bytes = readFileSync(await (await download).path());
  assert.equal(bytes.toString('ascii', 0, 5), '%PDF-');
  console.log('Sample started, result visible, PDF bytes:', bytes.length);
  const names = await page.evaluate(() => window.__shipsiteEvents?.map(event => event.name) ?? []);
  for (const name of ['task_start', 'task_complete', 'export']) {
    console.log(name, names.includes(name) ? 'observed locally' : 'NOT observed in local event buffer');
  }
} finally {
  await browser.close();
}
