import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchProductionDay, productionDay, rankMatches, selectExactMatch } from './search-model';
import { buildAuxiliary, buildTraceGraph } from './graph-model';
import type { TraceSearch } from '@/lib/api';

const batch = (id: string, producedAt: string | null, extra: object = {}) => ({ id, product: 'Labneh', lineId: 2, lineName: 'Dairy', producedAt, ingredients: [], finishedLots: [], warnings: [], ...extra });
const m = (id: string, batches: ReturnType<typeof batch>[], type: 'batch' | 'raw_lot' | 'finished_lot' = 'batch') => ({ type, id, rawLot: null, finishedLot: null, batches, warnings: [] });
const now = new Date('2025-03-20T10:00:00Z');

test('production day uses Asia/Gaza calendar for zoned instants', () => {
  assert.equal(productionDay('2025-03-19T23:30:00Z'), '2025-03-20');
  assert.equal(productionDay('2025-03-19'), '2025-03-19');
  assert.equal(productionDay('2025-03-19 22:00'), '2025-03-19');
  assert.equal(productionDay('garbage'), null);
  assert.equal(productionDay(null), null);
});

test('multi-batch match uses the latest linked batch date', () => {
  assert.equal(matchProductionDay(m('X', [batch('A', '2025-03-01'), batch('B', '2025-03-11'), batch('C', null)])), '2025-03-11');
});

test('ranks newest first, unknown last, stable ties', () => {
  const data = { query: 'q', scopeNotice: null, matches: [m('U1', [batch('U1', null)]), m('A', [batch('A', '2025-03-01')]), m('B', [batch('B', '2025-03-18')]), m('U2', []), m('B2', [batch('B2', '2025-03-18')])] } as TraceSearch;
  assert.deepEqual(rankMatches(data, 'all', now).map(r => r.match.id), ['B', 'B2', 'A', 'U1', 'U2']);
  assert.deepEqual(rankMatches(data, '7d', now).map(r => r.match.id), ['B', 'B2']);
  assert.deepEqual(rankMatches(data, '30d', now).map(r => r.match.id), ['B', 'B2', 'A']);
});

test('7-day window is inclusive of today minus 6', () => {
  const data = { query: 'q', scopeNotice: null, matches: [m('E', [batch('E', '2025-03-14')]), m('O', [batch('O', '2025-03-13')])] } as TraceSearch;
  assert.deepEqual(rankMatches(data, '7d', now).map(r => r.match.id), ['E']);
});

test('same-day results sort by recorded production time', () => {
  const data = { query: 'q', scopeNotice: null, matches: [m('EARLY', [batch('EARLY', '2025-03-20 08:00:00')]), m('LATE', [batch('LATE', '2025-03-20 17:00:00')])] } as TraceSearch;
  assert.deepEqual(rankMatches(data, 'all', now).map(r => r.match.id), ['LATE', 'EARLY']);
});

test('exact selection avoids type collisions', () => {
  const data = { query: 'q', scopeNotice: null, matches: [m('X1', [], 'raw_lot'), m('X1', [], 'batch')] } as TraceSearch;
  assert.deepEqual(selectExactMatch(data, 'batch', 'X1').matches.map(x => x.type), ['batch']);
});

test('auxiliary nodes come only from recorded fields', () => {
  const raw = { id: 'R1', ingredient: 'Milk', supplier: 'Nablus Dairy', receivedDate: null, expiryDate: null, available: true, warnings: [] };
  const raw2 = { ...raw, id: 'R2', supplier: null };
  const fin = { id: 'F1', product: 'Labneh', customer: 'Bravo Market', shipDate: null, quantity: null, available: true, warnings: [] };
  const fin2 = { ...fin, id: 'F2', customer: '  ' };
  const data = { query: 'q', scopeNotice: null, matches: [m('B1', [batch('B1', null, { ingredients: [raw, raw2], finishedLots: [fin, fin2] }), batch('B2', null, { lineId: null, lineName: null })])] } as TraceSearch;
  const aux = buildAuxiliary(buildTraceGraph(data));
  assert.deepEqual(aux.edges.map(e => e.key), ['supplier:nablus dairy->raw:R1', 'line:id-2->batch:B1', 'fin:F1->customer:bravo market']);
  assert.equal(aux.nodes.line[0].label, 'Dairy (ID 2)');
});
