// Browser-local regression coverage for the Traceability recall summary.
// Run: BASE_URL=https://<production-preview-host> node docs/testing/recall-report.playwright.mjs
// Auth, access, and trace replies are fulfilled in this browser context only; no DB writes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { chromium, request } from 'playwright';

const baseURL = process.env.BASE_URL;
assert.ok(baseURL, 'Set BASE_URL to the Production preview URL.');

const warning = { code: 'MISSING_NOTE', message: 'A source note was not recorded.' };
const raw = {
  id: 'RAW-77', ingredient: 'Cumin', supplier: 'North Mill',
  receivedDate: '2026-01-03', expiryDate: '2026-09-03', available: true, warnings: [warning],
};
const fin = {
  id: 'FIN-99', product: 'Cumin Blend', customer: '=2+3',
  shipDate: '2026-02-03', quantity: '12 cases', available: true, warnings: [],
};
const missing = {
  id: 'FIN-MISS', product: null, customer: null, shipDate: null, quantity: null,
  available: false, warnings: [{ code: 'MISSING', message: 'Source record incomplete.' }],
};
const batch = {
  id: 'BATCH-88', product: 'Cumin Blend', lineId: 1, lineName: 'Line 1',
  producedAt: '2026-01-20 10:30', ingredients: [raw], finishedLots: [fin, fin, missing],
  warnings: [{ code: 'CHECK', message: 'Review recorded batch note.' }],
};
const rawMatch = { type: 'raw_lot', id: raw.id, rawLot: raw, finishedLot: null, batches: [batch], warnings: [warning] };
const batchMatch = { type: 'batch', id: batch.id, rawLot: null, finishedLot: null, batches: [batch], warnings: [] };
const finishedMatch = { type: 'finished_lot', id: fin.id, rawLot: null, finishedLot: fin, batches: [batch], warnings: [] };

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
let accessVersion = 1;
let releaseSlow;
const attempts = new Map();
const manyLots = Array.from({ length: 70 }, (_, i) => ({
  id: `LOT-${String(i + 1).padStart(3, '0')}`, product: 'Batch Cumin',
  customer: `Customer ${i + 1}`, shipDate: '2026-06-01', quantity: '12 cases',
  available: true,
  warnings: i === 69 ? [{ code: 'LAST', message: 'Terminal warning appears after all rows.' }] : [],
}));
const manyBatch = {
  id: 'PRINT-MANY', product: 'Many Row Blend', lineId: 1, lineName: 'Line 1',
  producedAt: '2026-06-01 10:00', ingredients: [], finishedLots: manyLots, warnings: [],
};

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
      canRecord: true, canApprove: true, canCorrectApproved: true, version: accessVersion,
    }),
  }));
  await context.route('**/api/traceability/search**', async route => {
    const id = new URL(route.request().url()).searchParams.get('id') ?? '';
    const attempt = (attempts.get(id) ?? 0) + 1;
    attempts.set(id, attempt);
    if (id === 'SLOW-OLD') await new Promise(resolve => { releaseSlow = resolve; });
    if (id === 'FAIL-500' && attempt === 1) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"fixture failure"}' });
    }
    if (id === 'DENIED-CHANGE') {
      accessVersion = 2;
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"scope changed"}' });
    }
    let matches = [];
    if (id === 'RAW-77') matches = [rawMatch];
    if (id === 'BATCH-88' || id === 'FAIL-500') matches = [batchMatch];
    if (id === 'FIN-99') matches = [finishedMatch];
    if (id === 'MULTI-01') matches = [rawMatch, batchMatch, finishedMatch];
    if (id === 'ROOT-ONLY') matches = [{
      type: 'finished_lot', id, rawLot: null, finishedLot: { ...fin, id, quantity: '8 bags' }, batches: [], warnings: [],
    }];
    if (id === 'PRINT-MANY') matches = [{
      type: 'batch', id, rawLot: null, finishedLot: null, batches: [manyBatch], warnings: [],
    }];
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        query: id, matches,
        scopeNotice: id === 'RESTRICTED' ? 'Some matching records are outside your authorized scope.' : null,
      }),
    }).catch(() => {}); // The deliberately stale request may have been aborted.
  });
  await context.route(url => {
    const u = new URL(url);
    return u.pathname.endsWith('/api/traceability/search') && u.searchParams.get('id') === 'RESTRICTED';
  }, route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      query: 'RESTRICTED', matches: [batchMatch],
      scopeNotice: 'Some matching records are outside your authorized scope.',
    }),
  }));

  const unauth = await (await request.newContext({ baseURL })).get('/api/traceability/search?id=NO_SUCH_TEST_ID');
  assert.equal(unauth.status(), 401, 'unauthenticated API access remains denied');

  await page.goto('/traceability');
  await page.getByTestId('form-trace-search').waitFor();
  assert.match(await page.locator('[aria-current="step"]').innerText(), /Task 5.*Current/s);
  await page.getByTestId('link-nav-production').click();
  assert.match(page.url(), /\/production$/);
  await page.getByTestId('link-nav-traceability').click();
  await page.getByTestId('form-trace-search').waitFor();

  const input = page.getByTestId('input-trace-id');
  for (const [id, type] of [
    ['RAW-77', 'Raw material lot'], ['BATCH-88', 'Production batch'], ['FIN-99', 'Finished lot'],
  ]) {
    await input.fill(id);
    await page.getByTestId('button-trace-search').click();
    await page.getByText(`1 match for ${id}`).waitFor();
    await assert.doesNotReject(() => page.getByTestId('button-recall-report').waitFor());
    assert.match(await page.getByTestId('select-recall-result').locator('option:checked').textContent(), new RegExp(type));
  }

  await page.getByTestId('tab-ingredient-tracing').click();
  await page.getByTestId('input-trace-root').fill('RAW-77');
  await page.getByTestId('button-trace-root-search').click();
  await page.getByTestId('section-trace-tree').waitFor();
  assert.match(await page.getByTestId('section-trace-tree').innerText(), /BATCH-88/);
  assert.match(await page.getByTestId('section-trace-tree').innerText(), /FIN-MISS/);

  await page.getByTestId('tab-unified-search').click();
  await input.fill('MULTI-01');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('3 matches for MULTI-01').waitFor();
  assert.equal(await page.getByTestId('select-recall-result').locator('option').count(), 3);
  await page.getByTestId('select-recall-result').selectOption('2');
  await page.getByTestId('button-recall-report').click();
  const dialog = page.getByTestId('dialog-recall-report');
  await dialog.getByText('Recall summary — FIN-99').waitFor();
  assert.match(await dialog.innerText(), /Resolved search:\s*MULTI-01/);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByTestId('dialog-recall-report').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Generate Recall Report');

  // Edit only the draft: the already resolved result and report remain BATCH-88.
  await input.fill('BATCH-88');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('1 match for BATCH-88').waitFor();
  await page.getByTestId('button-recall-report').click();
  await page.getByRole('button', { name: 'Close' }).click();
  await input.fill('FIN-99');
  assert.match(await page.getByTestId('section-trace-results').innerText(), /1 match for BATCH-88/);
  await page.getByTestId('button-recall-report').click();
  assert.match(await dialog.innerText(), /Recall summary — BATCH-88/);
  assert.match(await dialog.innerText(), /FIN-MISS: Quantity not recorded/);
  assert.equal(await dialog.locator('tbody tr').count(), 2);
  assert.equal((await dialog.locator('tbody tr').allTextContents()).filter(row => row.includes('FIN-99')).length, 1);

  const csvDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const csvFile = `/tmp/recall-${process.pid}.csv`;
  await (await csvDownload).saveAs(csvFile);
  const csv = await fs.readFile(csvFile, 'utf8');
  assert.match(csv, /"Recall summary","BATCH-88"/);
  assert.match(csv, /"'=2\+3","FIN-99"/);
  assert.match(csv, /"12 cases"/);
  assert.equal((csv.match(/"FIN-99"/g) ?? []).length, 1);
  assert.match(csv, /FIN-MISS: Quantity not recorded/);
  await page.getByRole('button', { name: 'Close' }).click();

  await input.fill('ROOT-ONLY');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('1 match for ROOT-ONLY').waitFor();
  await page.getByTestId('button-recall-report').click();
  assert.match(await dialog.innerText(), /No linked batches are available/);
  assert.match(await dialog.innerText(), /ROOT-ONLY.*8 bags/s);
  await page.getByRole('button', { name: 'Close' }).click();

  await input.fill('RESTRICTED');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('1 match for RESTRICTED').waitFor();
  await page.getByTestId('button-recall-report').click();
  assert.match(await dialog.getByLabel('Report scope').innerText(), /outside your authorized scope/);
  await page.getByRole('button', { name: 'Close' }).click();

  await input.fill('SLOW-OLD');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('Searching for SLOW-OLD').waitFor();
  assert.equal(await page.getByTestId('section-trace-results').count(), 0);
  await input.fill('BATCH-88');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('1 match for BATCH-88').waitFor();
  releaseSlow?.();
  assert.match(await page.getByTestId('section-trace-results').innerText(), /1 match for BATCH-88/);

  await input.fill('FAIL-500');
  await page.getByTestId('button-trace-search').click();
  await page.getByTestId('status-trace-error').waitFor();
  assert.equal(await page.getByTestId('section-trace-results').count(), 0);
  assert.equal(await page.getByTestId('button-recall-report').count(), 0);

  await input.fill('BATCH-88');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('1 match for BATCH-88').waitFor();
  await input.fill('DENIED-CHANGE');
  await page.getByTestId('button-trace-search').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="input-trace-id"]')?.value === '');
  assert.equal(await page.getByTestId('section-trace-results').count(), 0);
  assert.equal(await page.getByTestId('button-recall-report').count(), 0);

  await input.fill('ROOT-ONLY');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('1 match for ROOT-ONLY').waitFor();
  await page.getByTestId('button-recall-report').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400); // Let the dialog entrance transition settle before measuring.
  const widths = await page.evaluate(() => ({
    viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth,
  }));
  assert.ok(widths.document <= widths.viewport && widths.body <= widths.viewport, JSON.stringify(widths));
  const dialogBox = await dialog.boundingBox();
  assert.ok(dialogBox && dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= 390, JSON.stringify(dialogBox));
  await page.getByRole('button', { name: 'Close' }).click();
  await page.setViewportSize({ width: 1280, height: 900 });

  await input.fill('PRINT-MANY');
  await page.getByTestId('button-trace-search').click();
  await page.getByText('1 match for PRINT-MANY').waitFor();
  await page.getByTestId('button-recall-report').click();
  assert.equal(await dialog.locator('tbody tr').count(), 70);
  assert.match(await dialog.innerText(), /Terminal warning appears after all rows/);
  await page.evaluate(() => { window.__printCalls = 0; window.print = () => { window.__printCalls += 1; }; });
  await page.getByRole('button', { name: 'Print' }).click();
  assert.equal(await page.evaluate(() => window.__printCalls), 1);
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ format: 'A4', printBackground: true });
  const pdfFile = `/tmp/recall-${process.pid}.pdf`;
  await fs.writeFile(pdfFile, pdf);
  assert.ok(pdf.length > 10000);
  try {
    const text = execFileSync('pdftotext', [pdfFile, '-'], { encoding: 'utf8' });
    const info = execFileSync('pdfinfo', [pdfFile], { encoding: 'utf8' });
    assert.match(info, /Pages:\s+[2-9]\d*/);
    assert.match(text, /LOT-070/);
    assert.match(text, /Terminal warning appears after all rows/);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    console.warn('pdftotext/pdfinfo unavailable; PDF saved for external multi-page inspection.');
  }
  console.log(`Recall report checks passed. PDF saved to ${pdfFile}; use pdfinfo/pdftotext to inspect pages and terminal row.`);
} finally {
  await context.close();
  await browser.close();
}
