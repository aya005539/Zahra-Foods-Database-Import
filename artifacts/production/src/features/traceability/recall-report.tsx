import { useId, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer } from 'lucide-react';
import type { TraceSearch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { buildRecallReport, recallCsv, recorded, type RecallReport } from './recall-model';
import { TRACE_TZ, todayIn } from './search-model';
import './recall-report.css';

export const REPORT_HEADING = 'Zahra Foods — Recall Report';

function downloadCsv(report: RecallReport) {
  const url = URL.createObjectURL(new Blob([recallCsv(report)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `recall-${report.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Evidence-bound recall report dialog for one selected match. Shared by result cards and the tree view. */
export function RecallReportDialog({ data, index, trigger, testKey = '' }: { data: TraceSearch; index: number; trigger: ReactNode; testKey?: string }) {
  const [open, setOpen] = useState(false);
  const report = useMemo(() => buildRecallReport(data, index), [data, index]);
  const generated = todayIn(TRACE_TZ);
  const sfx = testKey ? `-${testKey}` : '';
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto" data-testid={`dialog-recall-report${sfx}`}>
        <DialogHeader>
          <DialogTitle>{REPORT_HEADING}</DialogTitle>
          <DialogDescription>Recorded affected finished lots for <span className="font-mono">{report.id}</span>. Review the scope and warnings before use.</DialogDescription>
        </DialogHeader>
        <ReportBody report={report} generated={generated} />
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => window.print()} data-testid={`button-recall-print${sfx}`}><Printer aria-hidden="true" className="mr-2 h-4 w-4" />Print</Button>
          <Button variant="outline" onClick={() => downloadCsv(report)} data-testid={`button-recall-csv${sfx}`}><Download aria-hidden="true" className="mr-2 h-4 w-4" />Export CSV</Button>
        </div>
      </DialogContent>
      {open && createPortal(<article className="recall-print">
        <h1>{REPORT_HEADING}</h1>
        <ReportBody report={report} generated={generated} />
      </article>, document.body)}
    </Dialog>
  );
}

export function RecallReportAction({ data }: { data: TraceSearch }) {
  const [index, setIndex] = useState(0);
  const selectId = useId();
  const single = data.matches.length === 1;
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border bg-card p-4">
      <div className="min-w-0 flex-1">
        {single ? (
          <p className="text-sm"><span className="font-semibold">Recall report for </span><span className="font-mono">{data.matches[0].id}</span></p>
        ) : (<>
          <label htmlFor={selectId} className="mb-1 block text-sm font-semibold">Recall report result</label>
          <select id={selectId} value={index} onChange={e => setIndex(Number(e.target.value))}
            className="min-h-11 w-full rounded-md border bg-background px-3" data-testid="select-recall-result">
            {data.matches.map((m, i) => <option key={`${m.type}:${m.id}`} value={i}>{m.id} — {m.type === 'batch' ? 'Production batch' : m.type === 'raw_lot' ? 'Raw material lot' : 'Finished lot'}</option>)}
          </select>
        </>)}
      </div>
      <RecallReportDialog data={data} index={index} trigger={<Button data-testid="button-recall-report"><Printer aria-hidden="true" className="mr-2 h-4 w-4" />Recall Report / CSV</Button>} />
    </div>
  );
}

function ReportBody({ report, generated }: { report: RecallReport; generated: string }) {
  const customers = [...new Set(report.lots.map(l => l.customer?.trim()).filter((c): c is string => !!c))];
  return <div className="space-y-4 [overflow-wrap:anywhere]">
    <p><strong>Report date:</strong> {generated} ({TRACE_TZ})<br /><strong>Selected ID:</strong> {report.id}<br /><strong>Selected type:</strong> {report.type.replaceAll('_', ' ')}<br /><strong>Resolved search:</strong> {report.query}</p>
    <p className="text-sm"><strong>Recorded customers ({customers.length}):</strong> {customers.length ? customers.join(', ') : 'None recorded'}</p>
    <section aria-label="Report scope"><h3 className="font-semibold">Scope</h3>{report.scope.map(s => <p key={s} className="text-sm">{s}</p>)}<p className="text-sm">This report is not a certification of safety or contamination status. Incident-based safety statuses shown on screen are not part of this report and do not confirm a recall decision or market withdrawal.</p></section>
    {report.warnings.length > 0 && <section aria-label="Report warnings"><h3 className="font-semibold">Warnings and missing records</h3><ul className="list-disc space-y-1 pl-5 text-sm">{report.warnings.map(w => <li key={w}>{w}</li>)}</ul></section>}
    <table className="w-full table-fixed border-collapse text-left text-sm">
      <caption className="mb-2 text-left font-semibold">Recorded affected finished lots ({report.lots.length})</caption>
      <thead><tr>{['Recorded customer', 'Lot ID', 'Recorded ship date', 'Recorded quantity'].map(h => <th scope="col" className="border p-2" key={h}>{h}</th>)}</tr></thead>
      <tbody>{report.lots.map(l => <tr key={l.id}>{[recorded(l.customer), l.id, recorded(l.shipDate), recorded(l.quantity)].map((v, i) => <td className="whitespace-pre-wrap border p-2 align-top" key={i}>{v}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
