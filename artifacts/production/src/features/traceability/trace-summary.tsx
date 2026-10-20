import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Printer } from 'lucide-react';
import type { TraceMatch, TraceSearch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { focusRing } from '@/features/batches/batch-shared';
import { buildRecallReport, recorded } from './recall-model';
import './recall-report.css';

const TYPE_LABEL: Record<string, string> = {
  raw_lot: 'Raw material lot',
  batch: 'Production batch',
  finished_lot: 'Finished lot',
};
export const matchTypeLabel = (t: string) => TYPE_LABEL[t] ?? t.replaceAll('_', ' ');

export interface SummaryLot { id: string; customer: string | null; product: string | null; shipDate: string | null; available: boolean }
export interface SummaryLine { batchId: string; line: string | null; product: string | null }

/** Direct associations only: each finished lot keeps its own recorded customer; each batch keeps its own line. */
export function buildMatchSummary(data: TraceSearch, index: number) {
  const match: TraceMatch = data.matches[index];
  const lots = new Map<string, SummaryLot>();
  const addLot = (l: TraceMatch['batches'][number]['finishedLots'][number]) => {
    if (!lots.has(l.id)) lots.set(l.id, { id: l.id, customer: l.customer, product: l.product, shipDate: l.shipDate, available: l.available });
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

export function TraceSummaryList({ data }: { data: TraceSearch }) {
  return (
    <ol className="space-y-4" data-testid="list-trace-summary">
      {data.matches.map((m, i) => <li key={`${m.type}:${m.id}`}><SummaryCard data={data} index={i} /></li>)}
    </ol>
  );
}

function SummaryCard({ data, index }: { data: TraceSearch; index: number }) {
  const s = useMemo(() => buildMatchSummary(data, index), [data, index]);
  const key = slug(`${s.match.type}-${s.match.id}`);
  return (
    <article className="overflow-hidden rounded-md border border-card-border bg-card [overflow-wrap:anywhere]" data-testid={`card-trace-summary-${key}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-card-border bg-muted/40 px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Match · {matchTypeLabel(s.match.type)}</p>
          <h3 className="mt-1 font-mono text-lg font-semibold" data-testid={`text-match-id-${key}`}>{s.match.id}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {s.warnings.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-600/40 bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid={`badge-warnings-${key}`}>
              <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
              {s.warnings.length} {s.warnings.length === 1 ? 'warning' : 'warnings'}
            </span>
          )}
          <SummaryPrint summary={s} testKey={key} />
        </div>
      </header>
      <div className="px-5 py-4"><SummaryFields s={s} testKey={key} /></div>
      {s.warnings.length > 0 && (
        <details className="border-t border-card-border px-5 py-3" data-testid={`details-warnings-${key}`}>
          <summary className={`cursor-pointer rounded-sm text-sm font-semibold ${focusRing}`}>Show warnings and missing records</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{s.warnings.map(w => <li key={w}>{w}</li>)}</ul>
        </details>
      )}
    </article>
  );
}

const Missing = ({ children }: { children: string }) => <span className="italic text-muted-foreground">{children}</span>;

function SummaryFields({ s, testKey }: { s: Summary; testKey?: string }) {
  const t = (n: string) => (testKey ? `${n}-${testKey}` : undefined);
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="min-w-0">
        <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Finished lot</dt>
        <dd className="mt-1 space-y-1" data-testid={t('text-summary-lots')}>
          {s.lots.length === 0 ? <Missing>No finished lot recorded</Missing> : s.lots.map(l => (
            <p key={l.id}><span className="font-mono font-semibold">{l.id}</span>{l.product ? <span className="text-sm text-muted-foreground"> · {l.product}</span> : null}{!l.available ? <span className="text-sm text-muted-foreground"> (record unavailable)</span> : null}</p>
          ))}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Customer</dt>
        <dd className="mt-1 space-y-1" data-testid={t('text-summary-customers')}>
          {s.lots.length === 0 ? <Missing>No customer recorded</Missing> : s.lots.map(l => (
            <p key={l.id}>{l.customer?.trim() ? <span className="font-semibold">{l.customer}</span> : <Missing>Not recorded</Missing>}{s.lots.length > 1 ? <span className="font-mono text-xs text-muted-foreground"> — lot {l.id}</span> : null}</p>
          ))}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Shipment Date</dt>
        <dd className="mt-1 space-y-1" data-testid={t('text-summary-dates')}>
          {s.lots.length === 0 ? <Missing>No finished lot recorded</Missing> : s.lots.map(l => (
            <p key={l.id}>{l.shipDate ? <time dateTime={l.shipDate} className="font-mono font-semibold">{l.shipDate}</time> : <Missing>Not recorded</Missing>}{s.lots.length > 1 ? <span className="font-mono text-xs text-muted-foreground"> — lot {l.id}</span> : null}</p>
          ))}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Line</dt>
        <dd className="mt-1 space-y-1" data-testid={t('text-summary-lines')}>
          {s.lines.length === 0 ? <Missing>No linked batch or line recorded</Missing> : s.lines.map(l => (
            <p key={l.batchId}>{l.line ? <span className="font-semibold">{l.line}</span> : <Missing>Line not recorded</Missing>}<span className="font-mono text-xs text-muted-foreground"> — batch {l.batchId}</span></p>
          ))}
        </dd>
      </div>
    </dl>
  );
}

function PrintBody({ s }: { s: Summary }) {
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <p><strong>Selected ID:</strong> {s.match.id}<br /><strong>Selected type:</strong> {matchTypeLabel(s.match.type)}<br /><strong>Resolved search:</strong> {s.query}</p>
      <table className="w-full table-fixed border-collapse text-left text-sm">
        <caption className="mb-2 text-left font-semibold">Finished lots and recorded customers ({s.lots.length})</caption>
        <thead><tr><th scope="col" className="border p-2">Finished lot</th><th scope="col" className="border p-2">Recorded customer</th><th scope="col" className="border p-2">Shipment Date</th></tr></thead>
        <tbody>{s.lots.length === 0 ? <tr><td colSpan={3} className="border p-2">No finished lot recorded</td></tr> : s.lots.map(l => <tr key={l.id}><td className="border p-2 align-top">{l.id}{!l.available ? ' (record unavailable)' : ''}</td><td className="border p-2 align-top">{recorded(l.customer)}</td><td className="border p-2 align-top">{recorded(l.shipDate)}</td></tr>)}</tbody>
      </table>
      <table className="w-full table-fixed border-collapse text-left text-sm">
        <caption className="mb-2 text-left font-semibold">Linked batches and lines ({s.lines.length})</caption>
        <thead><tr><th scope="col" className="border p-2">Batch</th><th scope="col" className="border p-2">Recorded line</th></tr></thead>
        <tbody>{s.lines.length === 0 ? <tr><td colSpan={2} className="border p-2">No linked batch recorded</td></tr> : s.lines.map(l => <tr key={l.batchId}><td className="border p-2 align-top">{l.batchId}</td><td className="border p-2 align-top">{recorded(l.line)}</td></tr>)}</tbody>
      </table>
      <section aria-label="Report scope"><h3 className="font-semibold">Scope</h3>{s.scope.map(x => <p key={x} className="text-sm">{x}</p>)}</section>
      {s.warnings.length > 0 && <section aria-label="Report warnings"><h3 className="font-semibold">Warnings and missing records</h3><ul className="list-disc space-y-1 pl-5 text-sm">{s.warnings.map(w => <li key={w}>{w}</li>)}</ul></section>}
    </div>
  );
}

function SummaryPrint({ summary: s, testKey }: { summary: Summary; testKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="min-h-9" data-testid={`button-print-report-${testKey}`}>
          <Printer aria-hidden="true" className="mr-2 h-4 w-4" /> Print report
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto" data-testid={`dialog-print-report-${testKey}`}>
        <DialogHeader>
          <DialogTitle>Trace summary — {s.match.id}</DialogTitle>
          <DialogDescription>Direct lot, customer and line records for this match. Review scope and warnings before printing.</DialogDescription>
        </DialogHeader>
        <PrintBody s={s} />
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => window.print()} data-testid={`button-print-confirm-${testKey}`}><Printer aria-hidden="true" className="mr-2 h-4 w-4" /> Print</Button>
        </div>
      </DialogContent>
      {open && createPortal(<article className="recall-print"><h1>Trace summary — {s.match.id}</h1><PrintBody s={s} /></article>, document.body)}
    </Dialog>
  );
}
