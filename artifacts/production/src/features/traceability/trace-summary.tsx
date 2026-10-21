import { useMemo } from 'react';
import { AlertTriangle, GitBranch, Printer } from 'lucide-react';
import type { TraceMatch, TraceSafety, TraceSearch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { focusRing } from '@/features/batches/batch-shared';
import { buildRecallReport } from './recall-model';
import { RecallReportDialog } from './recall-report';
import { FullTreeDialog } from './full-tree';
import { SafetyBadge } from './safety-ui';
import { mergeSafety, safetyOf } from './safety-model';
import { batchQuantityKg, batchShift, productionDay, type RankedMatch } from './search-model';

const TYPE_LABEL: Record<string, string> = {
  raw_lot: 'Raw material lot',
  batch: 'Production batch',
  finished_lot: 'Finished lot',
};
export const matchTypeLabel = (t: string) => TYPE_LABEL[t] ?? t.replaceAll('_', ' ');

export interface SummaryLot { id: string; customer: string | null; product: string | null; shipDate: string | null; available: boolean; safety: TraceSafety }
export interface SummaryLine { batchId: string; line: string | null; product: string | null }

/** Direct associations only: each finished lot keeps its own recorded customer; each batch keeps its own line. */
export function buildMatchSummary(data: TraceSearch, index: number) {
  const match: TraceMatch = data.matches[index];
  const lots = new Map<string, SummaryLot>();
  const addLot = (l: TraceMatch['batches'][number]['finishedLots'][number]) => {
    const prev = lots.get(l.id);
    if (!prev) lots.set(l.id, { id: l.id, customer: l.customer, product: l.product, shipDate: l.shipDate, available: l.available, safety: safetyOf(l) });
    else prev.safety = mergeSafety(prev.safety, safetyOf(l));
  };
  if (match.finishedLot) addLot(match.finishedLot);
  const lines = new Map<string, SummaryLine>();
  for (const b of match.batches) {
    b.finishedLots.forEach(addLot);
    if (!lines.has(b.id)) lines.set(b.id, { batchId: b.id, line: b.lineName?.trim() ? b.lineName : b.lineId != null ? `Line ${b.lineId}` : null, product: b.product });
  }
  const customers = [...new Set([...lots.values()].map(l => l.customer?.trim()).filter((c): c is string => !!c))];
  const lineNames = [...new Set([...lines.values()].map(l => l.line).filter((c): c is string => !!c))];
  const report = buildRecallReport(data, index);
  return { match, query: data.query, lots: [...lots.values()], lines: [...lines.values()], customers, lineNames, warnings: report.warnings, scope: report.scope };
}
type Summary = ReturnType<typeof buildMatchSummary>;

const slug = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

export function TraceSummaryList({ data, rows }: { data: TraceSearch; rows: RankedMatch[] }) {
  return (
    <ol className="space-y-4" data-testid="list-trace-summary">
      {rows.map((r) => <li key={`${r.match.type}:${r.match.id}`}><SummaryCard data={data} index={r.index} day={r.day} /></li>)}
    </ol>
  );
}

const Missing = ({ children = 'Not recorded' }: { children?: string }) => <span className="italic text-muted-foreground">{children}</span>;

function SummaryCard({ data, index, day }: { data: TraceSearch; index: number; day: string | null }) {
  const s = useMemo(() => buildMatchSummary(data, index), [data, index]);
  const key = slug(`${s.match.type}-${s.match.id}`);
  const multi = s.match.batches.length > 1;
  return (
    <article className="overflow-hidden rounded-md border border-card-border bg-card [overflow-wrap:anywhere]" data-testid={`card-trace-summary-${key}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-card-border bg-muted/40 px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Match · {matchTypeLabel(s.match.type)}</p>
          <h3 className="mt-1 font-mono text-lg font-semibold" data-testid={`text-match-id-${key}`}>{s.match.id}</h3>
          <p className="mt-1"><SafetyBadge safety={safetyOf(s.match.type === 'raw_lot' ? s.match.rawLot : s.match.type === 'finished_lot' ? s.match.finishedLot : s.match.batches.find(b => b.id === s.match.id))} testId={`safety-match-${key}`} /></p>
          <p className="mt-1 text-xs text-muted-foreground" data-testid={`text-match-date-${key}`}>
            Production date{multi ? ' (latest linked batch)' : ''}: {day ? <time dateTime={day} className="font-mono font-semibold text-foreground">{day}</time> : <Missing>Unknown</Missing>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {s.warnings.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-600/40 bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid={`badge-warnings-${key}`}>
              <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
              {s.warnings.length} {s.warnings.length === 1 ? 'warning' : 'warnings'}
            </span>
          )}
          <RecallReportDialog data={data} index={index} testKey={key} trigger={
            <Button size="sm" variant="outline" className="min-h-9" data-testid={`button-print-report-${key}`}><Printer aria-hidden="true" className="mr-2 h-4 w-4" />Print Recall Report</Button>
          } />
          <FullTreeDialog match={s.match} testKey={key} trigger={
            <Button size="sm" className="min-h-9" data-testid={`button-view-tree-${key}`}><GitBranch aria-hidden="true" className="mr-2 h-4 w-4" />View Full Tree</Button>
          } />
        </div>
      </header>
      <div className="space-y-4 px-5 py-4">
        <LotFields s={s} testKey={key} />
        <BatchFields s={s} testKey={key} />
      </div>
      {s.warnings.length > 0 && (
        <details className="border-t border-card-border px-5 py-3" data-testid={`details-warnings-${key}`}>
          <summary className={`cursor-pointer rounded-sm text-sm font-semibold ${focusRing}`}>Show warnings and missing records</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{s.warnings.map(w => <li key={w}>{w}</li>)}</ul>
        </details>
      )}
    </article>
  );
}

const DT = ({ children }: { children: string }) => <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{children}</dt>;

function LotFields({ s, testKey }: { s: Summary; testKey: string }) {
  const many = s.lots.length > 1;
  return (
    <dl className="grid gap-4 sm:grid-cols-3">
      <div className="min-w-0"><DT>Lot ID</DT>
        <dd className="mt-1 space-y-1" data-testid={`text-summary-lots-${testKey}`}>
          {s.lots.length === 0 ? <Missing>No finished lot recorded</Missing> : s.lots.map(l => (
            <p key={l.id}><span className="font-mono font-semibold">{l.id}</span> <SafetyBadge safety={l.safety} testId={`safety-summary-lot-${testKey}-${slug(l.id)}`} />{!l.available ? <span className="text-sm text-muted-foreground"> (record unavailable)</span> : null}</p>
          ))}
        </dd>
      </div>
      <div className="min-w-0"><DT>Customer</DT>
        <dd className="mt-1 space-y-1" data-testid={`text-summary-customers-${testKey}`}>
          {s.lots.length === 0 ? <Missing>No customer recorded</Missing> : s.lots.map(l => (
            <p key={l.id}>{l.customer?.trim() ? <span className="font-semibold">{l.customer}</span> : <Missing />}{many ? <span className="font-mono text-xs text-muted-foreground"> — lot {l.id}</span> : null} <SafetyBadge safety={l.safety} testId={`safety-summary-customer-${testKey}-${slug(l.id)}`} /></p>
          ))}
        </dd>
      </div>
      <div className="min-w-0"><DT>Shipment Date</DT>
        <dd className="mt-1 space-y-1" data-testid={`text-summary-dates-${testKey}`}>
          {s.lots.length === 0 ? <Missing>No finished lot recorded</Missing> : s.lots.map(l => (
            <p key={l.id}>{l.shipDate ? <time dateTime={l.shipDate} className="font-mono font-semibold">{l.shipDate}</time> : <Missing />}{many ? <span className="font-mono text-xs text-muted-foreground"> — lot {l.id}</span> : null}</p>
          ))}
        </dd>
      </div>
    </dl>
  );
}

/** One row per linked batch; batch output quantities are never summed into finished-lot quantities. */
function BatchFields({ s, testKey }: { s: Summary; testKey: string }) {
  const batches = s.match.batches;
  if (batches.length === 0) return <p className="text-sm" data-testid={`text-summary-lines-${testKey}`}><Missing>No linked batch or line recorded</Missing></p>;
  const multi = batches.length > 1;
  return (
    <div className="overflow-x-auto rounded-md border border-card-border" data-testid={`text-summary-lines-${testKey}`}>
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
          <tr>{['Batch', 'Status', 'Product', 'Line ID', 'Shift', 'Batch output (kg)', 'Production Date'].map(h => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-card-border">
          {batches.map(b => {
            const q = batchQuantityKg(b);
            const d = productionDay(b.producedAt);
            return (
              <tr key={b.id} data-testid={`row-summary-batch-${testKey}-${slug(b.id)}`}>
                <th scope="row" className="px-3 py-2 font-mono font-semibold">{b.id}</th>
                <td className="px-3 py-2"><SafetyBadge safety={safetyOf(b)} testId={`safety-summary-batch-${testKey}-${slug(b.id)}`} /></td>
                <td className="px-3 py-2">{b.product?.trim() ? b.product : <Missing />}</td>
                <td className="px-3 py-2 font-mono">{b.lineId != null ? b.lineId : <Missing />}{b.lineName?.trim() ? <span className="ml-1 font-sans text-xs text-muted-foreground">{b.lineName}</span> : null}</td>
                <td className="px-3 py-2">{batchShift(b)?.trim() ? batchShift(b) : <Missing />}</td>
                <td className="px-3 py-2 font-mono tabular-nums">{q ? `${q} kg` : <Missing />}</td>
                <td className="px-3 py-2 font-mono">{d ? <time dateTime={d}>{d}</time> : <Missing>Unknown</Missing>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {multi ? <p className="border-t border-card-border px-3 py-2 text-xs text-muted-foreground">Quantities are recorded per batch and are not totals for the finished lots.</p> : null}
    </div>
  );
}
