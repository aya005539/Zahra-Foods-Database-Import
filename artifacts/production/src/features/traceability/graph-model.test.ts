import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTraceGraph } from './graph-model';
import type { TraceSearch } from '@/lib/api';

test('graph deduplicates shared records without inventing relationships', () => {
  const raw = { id: 'R1', ingredient: 'Flour', supplier: null, receivedDate: null, expiryDate: null, available: true, warnings: [] };
  const finished = { id: 'F1', product: 'Bread', customer: 'Customer', shipDate: null, quantity: null, available: true, warnings: [] };
  const batch = { id: 'B1', product: 'Bread', lineId: 1, lineName: 'Line 1', producedAt: null, ingredients: [raw], finishedLots: [finished], warnings: [] };
  const data: TraceSearch = { query: 'Bread', scopeNotice: null, matches: [
    { type: 'raw_lot', id: 'R1', rawLot: raw, finishedLot: null, batches: [batch], warnings: [] },
    { type: 'batch', id: 'B1', rawLot: null, finishedLot: null, batches: [batch], warnings: [] },
    { type: 'batch', id: 'B2', rawLot: null, finishedLot: null, batches: [{ ...batch, id: 'B2', ingredients: [], finishedLots: [] }], warnings: [{ code: 'missing', message: 'Missing links' }] },
  ] };
  const before = JSON.stringify(data);
  const graph = buildTraceGraph(data);
  assert.equal(graph.byKey.size, 4);
  assert.deepEqual(graph.edges.map(e => [e.from, e.to]), [['raw:R1', 'batch:B1'], ['batch:B1', 'fin:F1']]);
  assert.equal(graph.byKey.get('batch:B1')?.matched, true);
  assert.deepEqual([...graph.missingDownstream], ['batch:B2']);
  assert.equal(graph.byKey.get('batch:B2')?.warnings.length, 1);
  assert.equal(JSON.stringify(data), before);
});

test('same ID in different stages stays distinct and disconnected roots stay visible', () => {
  const raw = { id: 'SAME', ingredient: null, supplier: null, receivedDate: null, expiryDate: null, available: false, warnings: [] };
  const fin = { id: 'SAME', product: null, customer: null, shipDate: null, quantity: null, available: true, warnings: [] };
  const graph = buildTraceGraph({ query: 'SAME', scopeNotice: null, matches: [
    { type: 'raw_lot', id: 'SAME', rawLot: raw, finishedLot: null, batches: [], warnings: [] },
    { type: 'finished_lot', id: 'SAME', rawLot: null, finishedLot: fin, batches: [], warnings: [] },
  ] });
  assert.equal(graph.byKey.size, 2);
  assert.equal(graph.edges.length, 0);
  assert.equal(graph.nodes.raw[0].matched, true);
  assert.equal(graph.nodes.fin[0].matched, true);
});
