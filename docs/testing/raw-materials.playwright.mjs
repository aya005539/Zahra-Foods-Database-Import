// Browser-local fixture coverage for Raw Materials & Suppliers. No operational records are written.
// Run: BASE_URL=https://<production-preview-host> node docs/testing/raw-materials.playwright.mjs
import assert from 'node:assert/strict';
import { chromium, request } from 'playwright';
import { checkReceiptLayouts } from './raw-materials-layout.mjs';

const baseURL = process.env.BASE_URL;
assert.ok(baseURL, 'Set BASE_URL to the Production preview URL.');
const idMaterial = '11111111-1111-4111-8111-111111111111';
const idSupplier = '22222222-2222-4222-8222-222222222222';
const entry = (key, id, kind, name, receiptCount = 0, notes = null) => ({ key, id, kind, name, notes, receiptCount });
const registeredMat = entry('mat-cumin', '33333333-3333-4333-8333-333333333333', 'registered', 'Cumin');
const recordedSameMat = entry('recorded-cumin', null, 'recorded_name', 'Cumin', 1);
const materials = [registeredMat, recordedSameMat, entry('recorded-null', null, 'recorded_name', null, 1), entry('recorded-empty', null, 'recorded_name', '', 1), entry('recorded-space', null, 'recorded_name', '   ', 1)];
const registeredSup = entry('sup-north', '44444444-4444-4444-8444-444444444444', 'registered', 'North Mill');
const suppliers = [registeredSup, entry('sup-recorded', null, 'recorded_name', 'North Mill', 1), entry('sup-null', null, 'recorded_name', null, 1), entry('sup-empty', null, 'recorded_name', '')];
const receipts = [{ lotId: 'LOT-EXP', materialId: registeredMat.id, supplier: 'North Mill', ingredientName: 'Cumin', receivedDate: '2025-01-02', expiryDate: '2027-02-03' },
  { lotId: 'LOT-UNKNOWN', materialId: registeredMat.id, supplier: 'North Mill', ingredientName: 'Cumin', receivedDate: null, expiryDate: null }];
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
let role = 'admin';
let active = true;
let canManageAccess = true;
const calls = [];
const pageSize = 2;
const pageOf = (items, page) => ({ items: items.slice((page - 1) * pageSize, page * pageSize), page, hasMore: items.length > page * pageSize });
const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

try {
  await context.route('**/api/auth/user', route => json(route, 200, { user: {
    id: 'raw-fixture-user', email: 'raw-fixture@example.test', firstName: 'Raw', lastName: 'Fixture', profileImageUrl: null,
  } }));
  await context.route('**/api/access', route => json(route, 200, {
    subject: 'raw-fixture-user', role, active, lines: active && role !== 'blocked' ? [{ id: 1, name: 'Line 1' }] : [],
    canManageAccess, canRecord: true, canApprove: true, canCorrectApproved: true, version: 1,
  }));
  await context.route('**/api/raw-materials/**', async route => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname, method = req.method();
    let body = {};
    if (method === 'POST') body = req.postDataJSON();
    calls.push({ method, path, query: Object.fromEntries(u.searchParams), body });
    if (path.endsWith('/materials') && method === 'GET') {
      const q = (u.searchParams.get('query') ?? '').toLowerCase();
      const supplierQ = (u.searchParams.get('supplier') ?? '').toLowerCase();
      const from = u.searchParams.get('expiryFrom'), to = u.searchParams.get('expiryTo');
      const unknownExpiry = u.searchParams.get('unknownExpiry') === 'true';
      let list = materials.filter(e => !q || (e.name ?? '').toLowerCase().includes(q));
      if (supplierQ || from || to || unknownExpiry) list = list.filter(e => receipts.some(r =>
        r.materialId === e.id && (!supplierQ || (r.supplier ?? '').toLowerCase().includes(supplierQ)) &&
        (unknownExpiry ? r.expiryDate === null : (!from || (r.expiryDate && r.expiryDate >= from)) && (!to || (r.expiryDate && r.expiryDate <= to)))));
      return json(route, 200, pageOf(list, Number(u.searchParams.get('page') ?? 1)));
    }
    if (path.endsWith('/materials') && method === 'POST') {
      const e = entry(`registered:${idMaterial}`, idMaterial, 'registered', body.name, 0, body.notes);
      materials.push(e); return json(route, 201, e);
    }
    if (path.endsWith('/suppliers') && method === 'GET') {
      const q = (u.searchParams.get('query') ?? '').toLowerCase();
      return json(route, 200, pageOf(suppliers.filter(e => !q || (e.name ?? '').toLowerCase().includes(q)), Number(u.searchParams.get('page') ?? 1)));
    }
    if (path.endsWith('/suppliers') && method === 'POST') {
      const e = entry(`registered:${idSupplier}`, idSupplier, 'registered', body.name, 0, body.notes);
      suppliers.push(e); return json(route, 201, e);
    }
    if (path.endsWith('/detail') && method === 'GET') {
      const key = u.searchParams.get('key'), mat = materials.find(e => e.key === key);
      if (!mat) return json(route, 404, { error: 'Not found' });
      const matching = receipts.filter(r => r.materialId === mat.id);
      const p = Number(u.searchParams.get('page') ?? 1);
      return json(route, 200, { material: { ...mat, receiptCount: matching.length }, suppliers: matching.length ? [suppliers.find(s => s.id === idSupplier)].filter(Boolean) : [],
        receipts: matching.slice((p - 1) * 10, p * 10).map(({ lotId, ingredientName, supplier, receivedDate, expiryDate }) => ({ lotId, ingredientName, supplier, receivedDate, expiryDate })),
        page: p, hasMore: matching.length > p * 10 });
    }
    if (path.endsWith('/receipts') && method === 'POST') {
      if (receipts.some(r => r.lotId === body.lotId)) return json(route, 409, { error: 'Lot ID already exists' });
      const mat = materials.find(e => e.id === body.materialId), sup = suppliers.find(e => e.id === body.supplierId);
      const receipt = { lotId: body.lotId, materialId: body.materialId, ingredientName: mat?.name ?? null, supplier: sup?.name ?? null,
        receivedDate: body.receivedDate, expiryDate: body.expiryDate };
      receipts.push(receipt);
      for (const e of [mat, sup]) if (e) e.receiptCount += 1;
      return json(route, 201, { lotId: receipt.lotId, ingredientName: receipt.ingredientName, supplier: receipt.supplier,
        receivedDate: receipt.receivedDate, expiryDate: receipt.expiryDate });
    }
    if (path.endsWith('/evidence')) return json(route, 200, { lotId: u.searchParams.get('lotId'),
      notice: 'Evidence is limited to currently visible production lines; some downstream records may be outside this scope.',
      batches: [{ batchId: 'BATCH-FIX-1', lineId: 1, product: 'Fixture Granola' }],
      finishedLots: [{ lotId: 'FIN-FIX-1', product: 'Fixture Granola', customer: 'Fixture Market', shipDate: null, batchIds: ['BATCH-FIX-1'] },
        { lotId: 'FIN-MISSING', product: null, customer: null, shipDate: null, batchIds: [] }] });
    return json(route, 404, { error: `Unhandled fixture ${method} ${path}` });
  });

  const unauthClient = await request.newContext({ baseURL });
  const unauth = await unauthClient.get('/api/raw-materials/materials');
  assert.equal(unauth.status(), 401, 'real unauthenticated raw-material request must be denied');
  await unauthClient.dispose();

  await page.goto('/raw-materials');
  await page.getByTestId('form-register-material').waitFor();
  await page.getByTestId('input-register-material-name').fill('  Oats  ');
  await page.getByTestId('input-register-material-notes').fill('  test notes  ');
  await page.getByTestId('button-register-material-submit').click();
  await page.getByTestId('status-register-material-saved').waitFor();
  assert.deepEqual(calls.find(c => c.method === 'POST' && c.path.endsWith('/materials')).body, { name: '  Oats  ', notes: '  test notes  ' });
  assert.equal(materials.find(e => e.id === idMaterial).receiptCount, 0, 'registration alone creates no receipt');
  await page.getByTestId('link-raw-tab-suppliers').click();
  await page.getByTestId('input-register-supplier-name').fill('  Acme Supply  ');
  await page.getByTestId('input-register-supplier-notes').fill('');
  await page.getByTestId('button-register-supplier-submit').click();
  await page.getByTestId('status-register-supplier-saved').waitFor();
  assert.deepEqual(calls.find(c => c.method === 'POST' && c.path.endsWith('/suppliers')).body, { name: '  Acme Supply  ', notes: null });
  await page.reload();
  await page.getByTestId('link-raw-tab-suppliers').click();
  await page.getByTestId('input-supplier-search').fill('Acme');
  await page.getByTestId('row-raw-registered\\:22222222-2222-4222-8222-222222222222').waitFor().catch(async () => {
    await page.locator('[data-testid^="row-raw-"]').filter({ hasText: 'Acme Supply' }).waitFor();
  });
  await page.getByTestId('input-supplier-search').fill('');
  await page.getByTestId('row-raw-sup-recorded').waitFor();
  await page.getByTestId('row-raw-sup-recorded').getByText('Recorded name').waitFor();
  await page.getByTestId('input-supplier-search').fill('North');
  await page.getByTestId('row-raw-sup-north').waitFor();
  await page.getByTestId('input-supplier-search').fill('');
  await page.getByTestId('button-pager-suppliers-next').click();
  await page.getByTestId('row-raw-sup-null').waitFor();
  await page.getByTestId('row-raw-sup-empty').waitFor();
  assert.match(await page.getByTestId('row-raw-sup-empty').innerText(), /empty recorded name/);
  await page.getByTestId('link-raw-tab-materials').click();
  await page.getByTestId('input-material-search').fill('Oats');
  await page.locator('[data-testid^="row-raw-"]').filter({ hasText: 'Oats' }).waitFor();
  assert.ok(materials.find(e => e.id === idMaterial), 'fixture-backed registration persists across navigation and reload');
  assert.ok(suppliers.find(e => e.id === idSupplier), 'supplier fixture remains after reload');

  await page.getByTestId('input-material-search').fill('Cumin');
  await page.getByTestId('row-raw-mat-cumin').waitFor();
  await page.getByTestId('row-raw-recorded-cumin').waitFor();
  assert.match(await page.getByTestId('row-raw-mat-cumin').innerText(), /Registered/i);
  assert.match(await page.getByTestId('row-raw-recorded-cumin').innerText(), /Recorded name/i);
  await page.getByTestId('input-material-search').fill('');
  await page.waitForTimeout(350);
  await page.getByTestId('button-pager-materials-next').click();
  await page.getByTestId('row-raw-recorded-null').waitFor();
  await page.getByTestId('row-raw-recorded-empty').waitFor();
  assert.match(await page.getByTestId('row-raw-recorded-empty').innerText(), /empty recorded name/);
  await page.getByTestId('button-pager-materials-next').click();
  await page.getByTestId('row-raw-recorded-space').waitFor();
  assert.match(await page.getByTestId('row-raw-recorded-space').innerText(), /whitespace-only recorded name/);
  assert.ok(calls.some(c => c.path.endsWith('/materials') && c.query.page === '2'), 'materials pagination requested page 2');
  await page.getByTestId('button-pager-materials-prev').click();
  await page.getByTestId('button-pager-materials-prev').click();
  await page.getByTestId('input-material-supplier').fill('North');
  await page.getByTestId('row-raw-mat-cumin').waitFor();
  await page.waitForTimeout(350);
  await page.getByTestId('input-expiry-from').fill('2027-01-01');
  await page.getByTestId('input-expiry-to').fill('2027-12-31');
  await page.waitForTimeout(350);
  await page.getByTestId('row-raw-mat-cumin').waitFor();
  await page.getByTestId('checkbox-unknown-expiry').click();
  await page.waitForTimeout(350);
  await page.getByTestId('row-raw-mat-cumin').waitFor();
  assert.ok(calls.some(c => c.path.endsWith('/materials') && c.query.supplier === 'North' && c.query.expiryFrom === '2027-01-01' && c.query.expiryTo === '2027-12-31'), 'supplier and inclusive expiry filters passed to API');
  assert.ok(calls.some(c => c.path.endsWith('/materials') && c.query.unknownExpiry === 'true' && !c.query.expiryFrom), 'unknown expiry replaces range');

  await page.getByTestId('checkbox-unknown-expiry').click();
  await page.getByTestId('input-material-supplier').fill('');
  await page.getByTestId('input-expiry-from').fill('');
  await page.getByTestId('input-expiry-to').fill('');
  await page.getByTestId('input-material-search').fill('Oats');
  await page.locator('[data-testid^="link-raw-"]').filter({ hasText: 'Oats' }).click();
  await page.getByTestId('empty-detail-receipts').waitFor();
  assert.match(await page.getByTestId('card-material').innerText(), /Registered ID/i);
  await page.getByTestId('input-receipt-lot').fill('LOT-RECEIPT-001');
  await page.getByTestId('button-picker-material-clear').click();
  await page.getByTestId('input-picker-material-search').fill('Oats');
  await page.getByTestId('button-picker-material-option-11111111-1111-4111-8111-111111111111').waitFor();
  await page.getByTestId('button-picker-material-option-11111111-1111-4111-8111-111111111111').click();
  await page.getByTestId('input-picker-supplier-search').fill('Acme');
  await page.getByTestId('button-picker-supplier-option-22222222-2222-4222-8222-222222222222').waitFor();
  await page.getByTestId('button-picker-supplier-option-22222222-2222-4222-8222-222222222222').click();
  await page.getByTestId('input-receipt-received').fill('');
  await page.getByTestId('input-receipt-expiry').fill('');
  await page.getByTestId('button-receipt-submit').click();
  await page.getByTestId('status-receipt-saved').waitFor();
  const receiptCall = calls.find(c => c.method === 'POST' && c.path.endsWith('/receipts'));
  assert.deepEqual(receiptCall.body, { lotId: 'LOT-RECEIPT-001', materialId: idMaterial, supplierId: idSupplier, receivedDate: null, expiryDate: null },
    'receipt preserves lot text and transmits blank dates as null');
  await page.getByTestId('row-receipt-LOT-RECEIPT-001').waitFor();
  await page.getByTestId('button-evidence-LOT-RECEIPT-001').click();
  await page.getByTestId('row-evidence-batch-BATCH-FIX-1').waitFor();
  await page.getByTestId('row-evidence-finished-FIN-FIX-1').waitFor();
  const evidence = await page.getByTestId('panel-evidence-LOT-RECEIPT-001').innerText();
  assert.match(evidence, /Fixture Granola/); assert.match(evidence, /Fixture Market/);
  assert.match(evidence, /Not recorded/); assert.match(evidence, /currently visible production lines/);

  await page.getByTestId('input-receipt-lot').fill('LOT-RECEIPT-001');
  await page.getByTestId('button-receipt-submit').click();
  await page.getByTestId('error-receipt').waitFor();
  assert.equal(await page.getByTestId('input-receipt-lot').inputValue(), 'LOT-RECEIPT-001', '409 retains lot input');
  assert.equal(await page.getByTestId('text-picker-material-selected').count(), 1);
  assert.equal(await page.getByTestId('text-picker-supplier-selected').count(), 1);
  assert.equal(await page.getByTestId('input-receipt-received').inputValue(), '');
  assert.equal(await page.getByTestId('input-receipt-expiry').inputValue(), '');

  role = 'operator'; canManageAccess = false;
  await page.goto('/raw-materials');
  await page.getByTestId('input-material-search').waitFor();
  assert.equal(await page.getByTestId('form-register-material').count(), 0);
  assert.equal(await page.getByTestId('form-receipt').count(), 0);
  await page.goto('/raw-materials/suppliers');
  await page.getByTestId('input-supplier-search').waitFor();
  assert.equal(await page.getByTestId('form-register-supplier').count(), 0);
  active = true; role = 'blocked';
  await page.goto('/raw-materials');
  await page.getByTestId('status-raw-no-access').waitFor();
  assert.equal(await page.getByTestId('form-register-material').count(), 0);

  role = 'admin'; active = true; canManageAccess = true;
  await page.goto('/raw-materials');
  await page.getByTestId('input-material-search').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  const widths = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  assert.ok(widths.document <= widths.viewport && widths.body <= widths.viewport, `phone overflow: ${JSON.stringify(widths)}`);
  await checkReceiptLayouts(context, page);
  console.log('Raw materials and suppliers fixture checks passed; unauthenticated real API returned 401. Layout states use mocked APIs, not live integration.');
} finally {
  await context.close();
  await browser.close();
}
