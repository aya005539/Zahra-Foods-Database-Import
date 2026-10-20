// Read-only browser test for Traceability Unified Search.
// Run with Playwright installed and BASE_URL set to the Production preview, e.g.:
// BASE_URL=https://<preview-host> node docs/testing/traceability-search.playwright.mjs
// Auth/access and search replies are browser-local fixtures; this script does not write app data.
import assert from 'node:assert/strict';
import { chromium, request } from 'playwright';

const baseURL = process.env.BASE_URL;
assert.ok(baseURL, 'Set BASE_URL to the shared Production preview URL.');
const warning = { code: 'MISSING_NOTE', message: 'A source note was not recorded.' };
const raw = {
  id: 'RAW-77', ingredient: 'Cumin', supplier: 'North Mill',
  receivedDate: '2026-01-03', expiryDate: '2026-09-03',
  available: true, warnings: [warning],
};
const finished = {
  id: 'FIN-99', product: 'Cumin Blend', customer: 'Market Co.',
  shipDate: '2026-02-03', available: true, warnings: [],
};
const batch = {
  id: 'BATCH-88', product: 'Cumin Blend', lineId: 1, lineName: 'Line 1',
  producedAt: '2026-01-20 10:30', ingredients: [raw], finishedLots: [finished],
  warnings: [{ code: 'CHECK', message: 'Review recorded batch note.' }],
};
const rawMatch = { type: 'raw_lot', id: raw.id, rawLot: raw, finishedLot: null, batches: [batch], warnings: [warning] };
const batchMatch = { type: 'batch', id: batch.id, rawLot: null, finishedLot: null, batches: [batch], warnings: [] };
const finishedMatch = { type: 'finished_lot', id: finished.id, rawLot: null, finishedLot: finished, batches: [batch], warnings: [] };
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const calls = [];
const attempts = new Map();
let releaseSlow;

try {
  await context.route('**/api/auth/user', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ user: {
      id: 'mock-admin-1', email: 'trace-admin@example.test',
      firstName: 'Mock', lastName: 'Admin', profileImageUrl: null,
    } }),
  }));
  await context.route('**/api/access', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      subject: 'mock-admin-1', role: 'admin', active: true,
      lines: [{ id: 1, name: 'Line 1' }], canManageAccess: true,
      canRecord: true, canApprove: true, canCorrectApproved: true, version: 1,
    }),
  }));
  await context.route('**/api/traceability/search**', async route => {
    const id = new URL(route.request().url()).searchParams.get('id') ?? '';
    calls.push(id);
    attempts.set(id, (attempts.get(id) ?? 0) + 1);
    if (id === 'SLOW-OLD') await new Promise(resolve => { releaseSlow = resolve; });
    if (id === 'FAIL-500' && attempts.get(id) === 1) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"fixture failure"}' });
    }
    let matches = [];
    if (id === 'RAW-77') matches = [rawMatch];
    if (id === 'BATCH-88' || id === 'FAIL-500') matches = [batchMatch];
    if (id === 'FIN-99') matches = [finishedMatch];
    if (id === 'MULTI-01') matches = [rawMatch, batchMatch, finishedMatch];
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ query: id, matches, scopeNotice: null }),
    }).catch(() => {}); // expected if the deliberately stale request was aborted
  });

  // Independent unauthenticated client: this request is not covered by browser route mocks.
  const unauthClient = await request.newContext({ baseURL });
  const unauth = await unauthClient.get('/api/traceability/search?id=NO_SUCH_TEST_ID');
  assert.equal(unauth.status(), 401);
  await unauthClient.dispose();

  await page.goto('/traceability');
  await page.getByTestId('form-trace-search').waitFor();
  assert.equal(await page.getByTestId('text-account-name').innerText(), 'Mock Admin');
  await page.getByTestId('input-trace-id').press('Enter');
  assert.equal(calls.length, 0, 'empty Enter must not call search');
  await page.getByTestId('text-trace-input-error').waitFor();

  await page.getByTestId('input-trace-id').fill('  RAW-77  ');
  await page.getByTestId('button-trace-search').click();
  await page.getByTestId('trace-match-raw_lot-RAW-77').waitFor();
  assert.equal(calls.at(-1), 'RAW-77', 'query is trimmed before sending');
  await page.getByTestId('trace-batch-BATCH-88').waitFor();
  await page.getByText('A source note was not recorded.').first().waitFor();

  for (const [id, match] of [['BATCH-88', 'trace-match-batch-BATCH-88'], ['FIN-99', 'trace-match-finished_lot-FIN-99']]) {
    await page.getByTestId('input-trace-id').fill(id);
    await page.getByTestId('button-trace-search').click();
    await page.getByTestId(match).waitFor();
  }
  await page.getByTestId('input-trace-id').fill('MULTI-01');
  await page.getByTestId('button-trace-search').click();
  for (const id of ['trace-match-raw_lot-RAW-77', 'trace-match-batch-BATCH-88', 'trace-match-finished_lot-FIN-99']) {
    await page.getByTestId(id).waitFor();
  }
  const searchInput = page.getByTestId('input-trace-id');
  await searchInput.fill('BATCH-88');
  await searchInput.press('Enter');
  await page.getByTestId('trace-match-batch-BATCH-88').waitFor();
  await searchInput.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await searchInput.evaluate(el => el === document.activeElement), true, 'keyboard focus returns to search input');

  await page.getByTestId('input-trace-id').fill('NO-MATCH-404');
  await page.getByTestId('button-trace-search').click();
  await page.getByTestId('section-trace-results').getByRole('heading', { name: 'No match for NO-MATCH-404' }).waitFor();
  await page.getByTestId('input-trace-id').fill('FAIL-500');
  await page.getByTestId('button-trace-search').click();
  await page.getByTestId('status-trace-error-retry').waitFor();
  await page.getByTestId('status-trace-error-retry').click();
  await page.getByTestId('trace-match-batch-BATCH-88').waitFor();

  await page.getByTestId('input-trace-id').fill('SLOW-OLD');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('Searching for SLOW-OLD').waitFor();
  await page.getByTestId('input-trace-id').fill('BATCH-88');
  await page.getByTestId('button-trace-search').click();
  await page.getByTestId('trace-match-batch-BATCH-88').waitFor();
  releaseSlow?.();
  await page.waitForTimeout(100);
  assert.match(await page.getByTestId('section-trace-results').innerText(), /1 match for BATCH-88/);

  await page.setViewportSize({ width: 390, height: 844 });
  const widths = await page.evaluate(() => ({
    viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth,
  }));
  assert.ok(widths.document <= widths.viewport && widths.body <= widths.viewport, JSON.stringify(widths));
  await page.reload();
  await page.getByTestId('status-trace-initial').waitFor();
  await page.getByTestId('link-nav-production').click();
  assert.match(page.url(), /\/production$/);
  await page.getByTestId('link-nav-traceability').click();
  assert.match(page.url(), /\/traceability$/);
  console.log('Traceability UI checks passed. Identity and search results were mocked; unauthenticated API returned 401.');
} finally {
  await context.close();
  await browser.close();
}
