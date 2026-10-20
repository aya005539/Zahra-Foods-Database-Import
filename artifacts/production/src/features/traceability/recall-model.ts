import type { TraceSearch, TraceFinishedLot } from '@/lib/api';

export const recorded = (value: string | null | undefined) => value?.trim() ? value : 'Not recorded';
export const RECALL_SCOPE = 'This summary contains only recorded relationships in the authorized trace result. It does not confirm shipments or exhaustive recall coverage. Sibling lots do not expand into additional batches. Quantities are recorded lot quantities, not allocations; no totals are inferred.';

export function buildRecallReport(data: TraceSearch, matchIndex: number) {
  const match = data.matches[matchIndex];
  if (!match) throw new Error('Select a resolved trace result.');
  const lots = new Map<string, TraceFinishedLot>();
  const warnings = new Set<string>();
  const addWarnings = (id: string, items: { message: string }[]) =>
    items.forEach(w => warnings.add(`${id}: ${w.message}`));
  addWarnings(match.id, match.warnings);
  if (match.rawLot) addWarnings(match.rawLot.id, match.rawLot.warnings);
  const addLot = (lot: TraceFinishedLot) => {
    if (!lots.has(lot.id)) lots.set(lot.id, lot);
    addWarnings(lot.id, lot.warnings);
    if (!lot.available) warnings.add(`${lot.id}: Linked finished-lot record is unavailable; linkage is incomplete.`);
    for (const [label, value] of [['Customer', lot.customer], ['Ship date', lot.shipDate], ['Quantity', lot.quantity]]) {
      if (!value?.trim()) warnings.add(`${lot.id}: ${label} not recorded.`);
    }
  };
  if (match.finishedLot) addLot(match.finishedLot);
  for (const batch of match.batches) {
    addWarnings(batch.id, batch.warnings);
    batch.ingredients.forEach(lot => addWarnings(lot.id, lot.warnings));
    batch.finishedLots.forEach(addLot);
    if (!batch.finishedLots.length) warnings.add(`${batch.id}: No downstream finished-lot links recorded.`);
  }
  if (!match.batches.length) warnings.add('No linked batches are available in this authorized result. Linkage may be missing or outside your access.');
  if (!lots.size) warnings.add('No downstream finished lots are recorded in this authorized result. This does not establish that no lots are affected.');
  return {
    id: match.id, type: match.type, query: data.query,
    scope: [RECALL_SCOPE, ...(data.scopeNotice ? [data.scopeNotice] : [])],
    warnings: [...warnings],
    lots: [...lots.values()],
  };
}
export type RecallReport = ReturnType<typeof buildRecallReport>;

/** Quote every field, and neutralize spreadsheet formulas even after leading whitespace. */
export function csvCell(value: string) {
  const safe = /^[\s\uFEFF]*[=+\-@]/u.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function recallCsv(report: RecallReport) {
  const metadata = [
    ['Recall summary', report.id],
    ['Selected type', report.type],
    ['Resolved search', report.query],
    ...report.scope.map(s => ['Scope', s]),
    ...report.warnings.map(w => ['Warning', w]),
    ['Recorded customer', 'Lot ID', 'Recorded ship date', 'Recorded quantity'],
    ...report.lots.map(l => [recorded(l.customer), l.id, recorded(l.shipDate), recorded(l.quantity)]),
  ];
  return '\uFEFF' + metadata.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
