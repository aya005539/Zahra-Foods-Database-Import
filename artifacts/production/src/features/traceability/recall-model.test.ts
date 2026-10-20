import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TraceSearch } from '@/lib/api';
import { buildRecallReport, csvCell, recallCsv, recorded } from './recall-model';

const lot = { id: 'F1', product: null, customer: 'Shop, "East"', shipDate: null, quantity: '12 cases / 6 kg', available: true, warnings: [] };
const batch = { id: 'B1', product: null, lineId: 1, lineName: 'One', producedAt: null, ingredients: [], finishedLots: [lot], warnings: [] };
const data: TraceSearch = {
  query: 'resolved search', scopeNotice: 'Only assigned lines. Other relationships may exist.',
  matches: [
    { id: 'R1', type: 'raw_lot', rawLot: null, finishedLot: null, batches: [batch, { ...batch, id: 'B2' }], warnings: [{ code: 'incomplete', message: 'Incomplete linkage.' }] },
    { id: 'ROOT', type: 'finished_lot', rawLot: null, finishedLot: { ...lot, id: 'ROOT', quantity: null }, batches: [], warnings: [] },
  ],
};
test('report uses selected resolved identity, deduplicates lots and retains scope and warnings', () => {
  const before = JSON.stringify(data);
  const report = buildRecallReport(data, 0);
  assert.equal(report.id, 'R1');
  assert.equal(report.query, 'resolved search');
  assert.equal(report.lots.length, 1);
  assert.equal(report.lots[0].quantity, '12 cases / 6 kg');
  assert.ok(report.scope.includes(data.scopeNotice!));
  assert.ok(report.warnings.includes('R1: Incomplete linkage.'));
  assert.ok(report.warnings.includes('F1: Ship date not recorded.'));
  assert.equal(JSON.stringify(data), before);
});
test('unlinked finished root remains, missing and empty states are explicit', () => {
  const root = buildRecallReport(data, 1);
  assert.equal(root.lots[0].id, 'ROOT');
  assert.equal(recorded(root.lots[0].quantity), 'Not recorded');
  assert.equal(recorded('  '), 'Not recorded');
  const empty = buildRecallReport({ ...data, matches: [{ ...data.matches[0], batches: [{ ...batch, finishedLots: [] }] }] }, 0);
  assert.equal(empty.lots.length, 0);
  assert.ok(empty.warnings.some(w => w.includes('No downstream')));
  assert.throws(() => buildRecallReport(data, 10));
});
test('CSV preserves identity, notices, units, multiline and quoted values; neutralizes formulas', () => {
  const report = buildRecallReport(data, 0);
  const csv = recallCsv(report);
  assert.ok(csv.includes('"Recall summary","R1"'));
  assert.ok(csv.includes('"Shop, ""East"""'));
  assert.ok(csv.includes('"12 cases / 6 kg"'));
  for (const text of [...report.scope, ...report.warnings]) assert.ok(csv.includes(csvCell(text)));
  for (const v of ['=1+1', ' +cmd', '-1', '@SUM(A1)', '\tformula', '\n=2', '\uFEFF=2']) assert.ok(csvCell(v).startsWith('"\''));
  assert.equal(csvCell('two\nlines'), '"two\nlines"');
});
