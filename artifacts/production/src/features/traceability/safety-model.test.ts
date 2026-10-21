import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAuxiliary, buildTraceGraph } from './graph-model';
import { mergeSafety, safetyOf, UNKNOWN_SAFETY } from './safety-model';
import type { TraceSearch } from '@/lib/api';

const raw = (id: string, safety?: object) => ({ id, ingredient: 'Flour', supplier: 'Mill Co', receivedDate: null, expiryDate: null, available: true, warnings: [], ...(safety ? { safety } : {}) });
const fin = (id: string, customer: string, safety?: object) => ({ id, product: 'Bread', customer, shipDate: null, quantity: null, available: true, warnings: [], ...(safety ? { safety } : {}) });
const red = { status: 'compromised', direct: true, downstream: false };
const yellow = { status: 'impacted', direct: false, downstream: true };

test('missing or invalid legacy safety is Unknown, never safe', () => {
  assert.deepEqual(safetyOf({}), UNKNOWN_SAFETY);
  assert.deepEqual(safetyOf(null), UNKNOWN_SAFETY);
  assert.deepEqual(safetyOf({ safety: { status: 'safe', direct: true, downstream: false } as never }), UNKNOWN_SAFETY);
});

test('red is never downgraded by yellow or unknown copies', () => {
  const r = safetyOf({ safety: red as never }), y = safetyOf({ safety: yellow as never });
  assert.equal(mergeSafety(r, y).status, 'compromised');
  assert.equal(mergeSafety(y, r).status, 'compromised');
  assert.equal(mergeSafety(r, UNKNOWN_SAFETY).status, 'compromised');
  assert.equal(mergeSafety(UNKNOWN_SAFETY, y).status, 'impacted');
});

test('graph uses server safety per node; customers are per finished lot; suppliers and lines carry none', () => {
  const b1 = { id: 'B1', product: 'Bread', lineId: 1, lineName: 'L1', producedAt: null, safety: yellow, ingredients: [raw('R1', red)], finishedLots: [fin('F1', 'Corner Shop', yellow)], warnings: [] };
  const b2 = { id: 'B2', product: 'Bread', lineId: 1, lineName: 'L1', producedAt: null, ingredients: [raw('R2')], finishedLots: [fin('F2', 'corner shop')], warnings: [] };
  const data = { query: 'x', scopeNotice: null, matches: [
    { type: 'batch', id: 'B1', rawLot: null, finishedLot: null, batches: [b1], warnings: [] },
    { type: 'batch', id: 'B2', rawLot: null, finishedLot: null, batches: [b2], warnings: [] },
    { type: 'raw_lot', id: 'R1', rawLot: raw('R1'), finishedLot: null, batches: [], warnings: [] },
  ] } as unknown as TraceSearch;
  const g = buildTraceGraph(data);
  assert.equal(g.byKey.get('raw:R1')?.safety.status, 'compromised');
  assert.equal(g.byKey.get('batch:B1')?.safety.status, 'impacted');
  assert.equal(g.byKey.get('fin:F1')?.safety.status, 'impacted');
  assert.equal(g.byKey.get('batch:B2')?.safety.status, 'unknown');
  assert.equal(g.byKey.get('fin:F2')?.safety.status, 'unknown');
  assert.equal(g.byKey.get('raw:R2')?.safety.status, 'unknown');
  const aux = buildAuxiliary(g);
  assert.equal(aux.nodes.customer.length, 2, 'same-name customers are not merged');
  const byVia = new Map(aux.nodes.customer.map(c => [c.via, c.safety?.status]));
  assert.equal(byVia.get('F1'), 'impacted');
  assert.equal(byVia.get('F2'), 'unknown');
  assert.ok(aux.nodes.supplier.every(n => n.safety === undefined));
  assert.ok(aux.nodes.line.every(n => n.safety === undefined));
  assert.ok(aux.edges.every(e => !e.from.startsWith('customer:')), 'customers are terminal, never propagation sources');
});
