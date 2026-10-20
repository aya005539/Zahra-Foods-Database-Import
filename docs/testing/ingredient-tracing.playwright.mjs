// Read-only browser test for the Ingredient Tracing UI.
// BASE_URL=https://<production-preview> node docs/testing/ingredient-tracing.playwright.mjs
// Identity, access, and traceability replies are browser-local fixtures; this test
// does not write operational data, grants, or users.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.BASE_URL;
assert.ok(baseURL, 'Set BASE_URL to the shared Production preview URL.');

const warning = { code: 'MISSING_NOTE', message: 'Receiving note was not recorded.' };
const raw1 = {
  id: 'RAW-101', ingredient: 'Cumin', supplier: 'North Mill',
  receivedDate: '2026-01-03', expiryDate: '2026-09-03', available: true, warnings: [warning],
};
const raw2 = {
  id: 'RAW-202', ingredient: 'Paprika', supplier: 'Red Valley',
  receivedDate: '2026-01-10', expiryDate: '2026-09-10', available: false, warnings: [],
};
const fin1 = {
  id: 'FIN-501', product: 'Cumin Blend', customer: 'Market Co.',
  shipDate: null, available: true, warnings: [],
};
const fin2 = {
  id: 'FIN-502', product: 'Spice Mix', customer: null,
  shipDate: '2026-02-03', available: false,
  warnings: [{ code: 'SHIP_NOTE', message: 'Recorded ship date; customer not recorded.' }],
};
const batch1 = {
  id: 'BATCH-301', product: 'Cumin Blend', lineId: 1, lineName: 'Line 1',
  producedAt: '2026-01-20 10:30', ingredients: [raw1], finishedLots: [fin1],
  warnings: [{ code: 'BATCH_NOTE', message: 'Review batch note.' }],
};
const batch2 = {
  id: 'BATCH-302', product: 'Spice Mix', lineId: 2, lineName: 'Line 2',
  producedAt: '2026-01-21 09:15', ingredients: [raw2], finishedLots: [fin2], warnings: [],
};
const batchShared = { ...batch1, id: 'SHARED-44' };
const finShared = { ...fin2, id: 'SHARED-44' };
const finMulti = { ...fin1, id: 'FIN-MULTI' };
const root = (type, id, name, detail) => ({ type, id, name, detail });
const optionSets = {
  CUMIN: [root('raw_lot', 'RAW-101', 'Cumin', 'Supplier North Mill')],
  'RAW-101': [root('raw_lot', 'RAW-101', 'Cumin', 'Supplier North Mill')],
  'BATCH-301': [root('batch', 'BATCH-301', 'Cumin Blend', 'Line 1')],
  'FIN-501': [root('finished_lot', 'FIN-501', 'Cumin Blend', 'Recorded finished lot')],
  'FIN-MULTI': [root('finished_lot', 'FIN-MULTI', 'Cumin Blend', 'Multiple sources')],
  AMBIGUOUS: [
    root('batch', 'SHARED-44', 'Cumin Blend', 'Production batch'),
    root('finished_lot', 'SHARED-44', 'Spice Mix', 'Finished goods lot'),
  ],
  RACE: [
    root('batch', 'SLOW-BATCH', 'Slow fixture batch', 'Delayed detail'),
    root('batch', 'BATCH-301', 'Cumin Blend', 'Line 1'),
  ],
  'TREE-ERROR': [root('batch', 'TREE-ERROR', 'Fixture batch', 'Retry detail')],
};

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
let access = {
  subject: 'mock-admin-1', role: 'admin', active: true, lines: [{ id: 1, name: 'Line 1' }],
  canManageAccess: true, canRecord: true, canApprove: true, canCorrectApproved: true, version: 1,
};
const attempts = new Map();
const rootCalls = [];
const treeCalls = [];
const answer = (route, status, body) => route.fulfill({
  status, contentType: 'application/json', body: JSON.stringify(body),
});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  await context.route(/\/api\/auth\/user(?:\?.*)?$/, (route) => answer(route, 200, {
    user: { id: 'mock-admin-1', email: 'trace-admin@example.test', firstName: 'Mock', lastName: 'Admin', profileImageUrl: null },
  }));
  await context.route(/\/api\/access(?:\?.*)?$/, (route) => answer(route, 200, access));

  // Regex matchers deliberately tolerate query strings while keeping all data local to this browser.
  await context.route(/\/api\/traceability\/roots(?:\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    const type = url.searchParams.get('type');
    const query = url.searchParams.get('query') ?? '';
    const pageNum = Number(url.searchParams.get('page') ?? 1);
    rootCalls.push({ type, query, page: pageNum });
    if (query === 'SLOW-ROOT') {
      await pause(700);
      return answer(route, 200, {
        items: [root(type, 'STALE-ROOT', 'Stale fixture root', 'Old request')],
        page: pageNum, hasMore: false, scopeNotice: null,
      }).catch(() => {});
    }
    if (query === 'DENIED') return answer(route, 403, { error: 'forbidden' });
    if (query === 'BROKEN' && !attempts.has('roots:BROKEN')) {
      attempts.set('roots:BROKEN', 1);
      return answer(route, 500, { error: 'fixture lookup failure' });
    }
    let items = optionSets[query] ?? [];
    if (query === 'BROKEN') {
      const id = type === 'batch' ? 'BATCH-301' : type === 'finished_lot' ? 'FIN-501' : 'RAW-101';
      items = [root(type, id, 'Fixture retry record', 'Retry succeeded')];
    }
    let hasMore = false;
    if (query === 'PAGED') {
      items = [root(type, pageNum === 1 ? 'PAGE-01' : 'PAGE-02', 'Cumin', `Page ${pageNum}`)];
      hasMore = pageNum === 1;
    }
    return answer(route, 200, {
      items: items.filter(item => item.type === type), page: pageNum, hasMore,
      scopeNotice: query === 'SCOPED' ? 'Some records are hidden outside your assigned lines.' : null,
    });
  });

  await context.route(/\/api\/traceability\/root(?:\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    const type = url.searchParams.get('type');
    const id = url.searchParams.get('id') ?? '';
    treeCalls.push({ type, id });
    if (id === 'SLOW-BATCH') {
      await pause(700);
      return answer(route, 200, {
        query: id, matches: [{ type: 'batch', id, rawLot: null, finishedLot: null, batches: [batch2], warnings: [] }],
        scopeNotice: null,
      }).catch(() => {});
    }
    const key = `tree:${type}:${id}`;
    if (id === 'TREE-ERROR' && !attempts.has(key)) {
      attempts.set(key, 1);
      return answer(route, 500, { error: 'fixture detail failure' });
    }
    let matches = [];
    if (id === 'RAW-101') matches = [{
      type: 'raw_lot', id, rawLot: raw1, finishedLot: null, batches: [batch1, batch2], warnings: [],
    }];
    if (id === 'BATCH-301') matches = [{
      type: 'batch', id, rawLot: null, finishedLot: null, batches: [batch1], warnings: [],
    }];
    if (id === 'SHARED-44' && type === 'batch') matches = [{
      type: 'batch', id, rawLot: null, finishedLot: null, batches: [batchShared], warnings: [],
    }];
    if (id === 'FIN-501') matches = [{
      type: 'finished_lot', id, rawLot: null, finishedLot: fin1, batches: [batch1], warnings: [],
    }];
    if (id === 'FIN-MULTI') matches = [{
      type: 'finished_lot', id, rawLot: null, finishedLot: finMulti, batches: [batch1, batch2], warnings: [],
    }];
    if (id === 'SHARED-44' && type === 'finished_lot') matches = [{
      type: 'finished_lot', id, rawLot: null, finishedLot: finShared, batches: [batch2], warnings: [],
    }];
    if (id === 'TREE-ERROR') matches = [{
      type: 'batch', id, rawLot: null, finishedLot: null, batches: [batch1], warnings: [],
    }];
    return answer(route, 200, { query: id, matches, scopeNotice: null });
  });

  await page.goto('/traceability');
  await page.getByTestId('tab-ingredient-tracing').click();
  assert.equal(await page.getByTestId('text-page-title').innerText(), 'Traceability');
  assert.equal(await page.getByTestId('text-trace-scope').innerText(), 'Scope: Administrator access: all production lines.');
  assert.equal(await page.getByTestId('status-root-loading').count(), 0, 'initial state has no pending lookup');

  const input = page.getByTestId('input-trace-root');
  const submit = async (query) => {
    await input.fill(query);
    await page.getByTestId('button-trace-root-search').click();
  };
  const choose = (type, id) => page.getByTestId(`button-root-${type}-${id}`);

  await submit('CUMIN');
  await choose('raw_lot', 'RAW-101').waitFor();
  assert.equal(rootCalls.at(-1).type, 'raw_lot');
  await choose('raw_lot', 'RAW-101').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('tree-batch-BATCH-301').waitFor();
  await page.getByTestId('tree-batch-BATCH-302').waitFor();
  assert.equal(await page.getByTestId('tree-finishedlot-FIN-501').locator('xpath=ancestor::*[@data-testid="tree-batch-BATCH-301"]').count(), 1);
  assert.equal(await page.getByTestId('tree-finishedlot-FIN-502').locator('xpath=ancestor::*[@data-testid="tree-batch-BATCH-302"]').count(), 1);
  assert.match(await page.getByTestId('tree-rawlot-RAW-101').innerText(), /Receiving note was not recorded/);
  assert.match(await page.getByTestId('tree-finishedlot-FIN-502').innerText(), /UNAVAILABLE|Unavailable/);
  assert.match(await page.getByTestId('tree-finishedlot-FIN-502').innerText(), /Not recorded/);
  assert.equal(await page.getByTestId('link-tree-batch-BATCH-301').getAttribute('href'), '/production/batches/BATCH-301');
  assert.equal(await page.getByTestId('section-trace-tree').locator('a[href*="supplier"], a[href*="customer"]').count(), 0);

  // Backward from a finished lot and from a batch: raw ingredients stay inside the correct batch.
  await page.getByTestId('toggle-direction-backward').click();
  await submit('FIN-501');
  await choose('finished_lot', 'FIN-501').click();
  await page.getByTestId('tree-rawlot-RAW-101').waitFor();
  assert.equal(await page.getByTestId('tree-rawlot-RAW-101').locator('xpath=ancestor::*[@data-testid="tree-batch-BATCH-301"]').count(), 1);
  await submit('FIN-MULTI');
  await choose('finished_lot', 'FIN-MULTI').click();
  await page.getByTestId('tree-rawlot-RAW-202').waitFor();
  assert.equal(await page.getByTestId('tree-rawlot-RAW-101').locator('xpath=ancestor::*[@data-testid="tree-batch-BATCH-301"]').count(), 1);
  assert.equal(await page.getByTestId('tree-rawlot-RAW-202').locator('xpath=ancestor::*[@data-testid="tree-batch-BATCH-302"]').count(), 1);
  await page.getByTestId('toggle-type-batch').click();
  await submit('BATCH-301');
  await choose('batch', 'BATCH-301').click();
  await page.getByTestId('tree-rawlot-RAW-101').waitFor();
  assert.equal(await page.getByTestId('tree-rawlot-RAW-101').locator('xpath=ancestor::*[@data-testid="tree-batch-BATCH-301"]').count(), 1);

  // Same visible ID remains distinct when the requested root type changes.
  await submit('AMBIGUOUS');
  await choose('batch', 'SHARED-44').waitFor();
  assert.equal(await choose('finished_lot', 'SHARED-44').count(), 0);
  await choose('batch', 'SHARED-44').click();
  await page.getByTestId('tree-batch-SHARED-44').waitFor();
  assert.equal(treeCalls.at(-1).type, 'batch');
  await page.getByTestId('toggle-type-finished').click();
  await submit('AMBIGUOUS');
  await choose('finished_lot', 'SHARED-44').click();
  await page.getByTestId('tree-finishedlot-SHARED-44').waitFor();
  assert.equal(treeCalls.at(-1).type, 'finished_lot');
  await page.getByTestId('toggle-type-batch').click();

  // Pagination, scoped empty results, and ordinary no-match state.
  await submit('PAGED');
  await choose('batch', 'PAGE-01').waitFor();
  await page.getByTestId('button-roots-next').click();
  await choose('batch', 'PAGE-02').waitFor();
  assert.match(await page.getByTestId('text-roots-page').innerText(), /Page 2/);
  await submit('SCOPED');
  await page.getByTestId('status-root-empty').waitFor();
  assert.match(await page.getByTestId('text-trace-scope').innerText(), /hidden outside your assigned lines/);
  await submit('NO-MATCH');
  await page.getByTestId('status-root-empty').waitFor();
  assert.match(await page.getByTestId('status-root-empty').innerText(), /Nothing found for NO-MATCH/);

  // Lookup and detail failures expose retry actions, with no results until success.
  await submit('BROKEN');
  await page.getByTestId('status-root-error').waitFor();
  await page.getByTestId('status-root-error-retry').click();
  await choose('batch', 'BATCH-301').waitFor();
  await submit('TREE-ERROR');
  await choose('batch', 'TREE-ERROR').click();
  await page.getByTestId('status-tree-error').waitFor();
  await page.getByTestId('status-tree-error-retry').click();
  await page.getByTestId('tree-batch-BATCH-301').waitFor();

  // Stale lookup after input/direction changes; stale tree after selecting another root.
  await submit('SLOW-ROOT');
  await page.getByTestId('status-root-loading').waitFor();
  await input.fill('BATCH-301');
  await submit('BATCH-301');
  await choose('batch', 'BATCH-301').waitFor();
  await pause(800);
  assert.equal(await choose('batch', 'STALE-ROOT').count(), 0);

  await submit('SLOW-ROOT');
  await page.getByTestId('status-root-loading').waitFor();
  await page.getByTestId('toggle-direction-forward').click();
  assert.equal(await page.getByTestId('status-root-loading').count(), 0);
  await pause(800);
  assert.equal(await page.getByTestId('section-trace-roots').count(), 0);

  // A pending detail is also discarded when the tracing direction changes.
  await page.getByTestId('toggle-direction-backward').click();
  await submit('RACE');
  await choose('batch', 'SLOW-BATCH').click();
  await page.getByTestId('status-tree-loading').waitFor();
  await page.getByTestId('toggle-direction-forward').click();
  await pause(800);
  assert.equal(await page.getByTestId('section-trace-tree').count(), 0);

  await page.getByTestId('toggle-direction-backward').click();
  await submit('RACE');
  await choose('batch', 'SLOW-BATCH').waitFor();
  await choose('batch', 'SLOW-BATCH').click();
  await page.getByTestId('status-tree-loading').waitFor();
  await choose('batch', 'BATCH-301').click();
  await page.getByTestId('tree-batch-BATCH-301').waitFor();
  await pause(800);
  const currentTree = await page.getByTestId('section-trace-tree').innerText();
  assert.match(currentTree, /Backward trace BATCH-301/);
  assert.doesNotMatch(currentTree, /Backward trace SLOW-BATCH/);
  assert.equal(await page.getByTestId('tree-batch-BATCH-302').count(), 0);

  // Keyboard navigation across tabs and direction/root buttons.
  await page.getByTestId('tab-unified-search').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByTestId('tab-ingredient-tracing').getAttribute('data-state'), 'active');
  await page.getByTestId('toggle-direction-forward').focus();
  await page.keyboard.press('Space');
  assert.equal(await page.getByTestId('toggle-direction-forward').getAttribute('aria-pressed'), 'true');
  await page.getByTestId('toggle-direction-backward').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.getByTestId('toggle-direction-backward').getAttribute('aria-pressed'), 'true');

  // Request cancellation on tab switch and input change while a detail request is pending.
  await page.getByTestId('toggle-type-batch').click();
  await submit('RACE');
  await choose('batch', 'SLOW-BATCH').click();
  await page.getByTestId('status-tree-loading').waitFor();
  await input.fill('BATCH-301');
  assert.equal(await page.getByTestId('status-tree-loading').count(), 0);
  await pause(800);
  assert.equal(await page.getByTestId('section-trace-tree').count(), 0);
  await submit('RACE');
  await choose('batch', 'SLOW-BATCH').click();
  await page.getByTestId('status-tree-loading').waitFor();
  await page.getByTestId('tab-unified-search').click();
  await page.getByTestId('tab-ingredient-tracing').click();
  await pause(800);
  assert.equal(await page.getByTestId('status-tree-loading').count(), 0);

  // 390px layout and protected/unassigned access states.
  await page.setViewportSize({ width: 390, height: 844 });
  const widths = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  assert.ok(widths.document <= widths.viewport && widths.body <= widths.viewport, JSON.stringify(widths));

  access = { ...access, role: 'staff', active: true, lines: [] };
  await page.reload();
  await page.getByTestId('status-no-lines').waitFor();
  access = { ...access, role: null, active: false };
  await page.reload();
  await page.getByTestId('status-unprovisioned').waitFor();
  access = {
    subject: 'mock-admin-1', role: 'admin', active: true, lines: [{ id: 1, name: 'Line 1' }],
    canManageAccess: true, canRecord: true, canApprove: true, canCorrectApproved: true, version: 1,
  };
  await page.reload();
  await page.getByTestId('tab-ingredient-tracing').click();
  await submit('DENIED');
  await page.getByTestId('status-root-forbidden').waitFor();

  console.log(`Ingredient Tracing UI fixtures passed. ${rootCalls.length} root lookups, ${treeCalls.length} typed root details; no app writes.`);
} finally {
  await context.close();
  await browser.close();
}
