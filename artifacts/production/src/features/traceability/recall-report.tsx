import { useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TraceSearch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { buildRecallReport, recallCsv, recorded, type RecallReport } from './recall-model';
import './recall-report.css';

export function RecallReportAction({ data }: { data: TraceSearch }) {
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const selectId = useId();
  const report = useMemo(() => buildRecallReport(data, index), [data, index]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([recallCsv(report)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `recall-${report.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border bg-card p-4">
      <div className="min-w-0 flex-1">
        <label htmlFor={selectId} className="mb-1 block text-sm font-semibold">Recall report result</label>
        <select id={selectId} value={index} onChange={e => setIndex(Number(e.target.value))}
          className="min-h-11 w-full rounded-md border bg-background px-3" data-testid="select-recall-result">
          {data.matches.map((m, i) => <option key={`${m.type}:${m.id}`} value={i}>{m.id} — {m.type === 'batch' ? 'Production batch' : m.type === 'raw_lot' ? 'Raw material lot' : 'Finished lot'}</option>)}
        </select>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild><Button data-testid="button-recall-report">Generate Recall Report</Button></DialogTrigger>
        <DialogContent className="max-w-4xl" data-testid="dialog-recall-report">
          <DialogHeader>
            <DialogTitle>Recall summary — {report.id}</DialogTitle>
            <DialogDescription>Recorded affected finished lots for the selected result. Review the scope and warnings before use.</DialogDescription>
          </DialogHeader>
          <ReportBody report={report} />
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => window.print()}>Print</Button>
            <Button variant="outline" onClick={download}>Export CSV</Button>
          </div>
        </DialogContent>
      </Dialog>
      {open && createPortal(<article className="recall-print">
        <h1>Recall summary — {report.id}</h1>
        <ReportBody report={report} />
      </article>, document.body)}
    </div>
  );
}

function ReportBody({ report }: { report: RecallReport }) {
  return <div className="space-y-4 [overflow-wrap:anywhere]">
    <p><strong>Selected ID:</strong> {report.id}<br /><strong>Selected type:</strong> {report.type.replaceAll('_', ' ')}<br /><strong>Resolved search:</strong> {report.query}</p>
    <section aria-label="Report scope"><h3 className="font-semibold">Scope</h3>{report.scope.map(s => <p key={s} className="text-sm">{s}</p>)}</section>
    {report.warnings.length > 0 && <section aria-label="Report warnings"><h3 className="font-semibold">Warnings and missing records</h3><ul className="list-disc space-y-1 pl-5 text-sm">{report.warnings.map(w => <li key={w}>{w}</li>)}</ul></section>}
    <table className="w-full table-fixed border-collapse text-left text-sm">
      <caption className="mb-2 text-left font-semibold">Recorded affected finished lots ({report.lots.length})</caption>
      <thead><tr>{['Recorded customer', 'Lot ID', 'Recorded ship date', 'Recorded quantity'].map(h => <th scope="col" className="border p-2" key={h}>{h}</th>)}</tr></thead>
      <tbody>{report.lots.map(l => <tr key={l.id}>{[recorded(l.customer), l.id, recorded(l.shipDate), recorded(l.quantity)].map((v, i) => <td className="whitespace-pre-wrap border p-2 align-top" key={i}>{v}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
