import { useState, useId, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useGetBatchReservationLinks, useCreateBatchReservationLink,
  getGetBatchReservationLinksQueryKey, type BatchReservationRecord, type BatchReservationInput,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ACCESS_REFRESH_MS, errorMessage, retryPolicy } from '@/app/session';
import { useRefreshAccessOnDenied } from '@/features/batches/batch-shared';

/** Shared by the existing reservation list and batch detail, not a separate workflow. */
export function BatchAllocationPanel({ kind, id }: { kind: 'batch' | 'reservation'; id: string }) {
  const [open, setOpen] = useState(false);
  return <div className="space-y-3 border-t border-border p-3">
    <Button variant="outline" aria-expanded={open} onClick={() => setOpen(v => !v)}>Batch / reservation allocations</Button>
    {open ? <AllocationContents key={`${kind}:${id}`} kind={kind} id={id} /> : null}
  </div>;
}

function AllocationContents({ kind, id }: { kind: 'batch' | 'reservation'; id: string }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<BatchReservationRecord | null>(null);
  const [quantity, setQuantity] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [pendingInput, setPendingInput] = useState<BatchReservationInput | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const formId = useId();
  const qc = useQueryClient();
  const query = { kind, id, page };
  const q = useGetBatchReservationLinks(query, { query: {
    queryKey: getGetBatchReservationLinksQueryKey(query), staleTime: 0,
    retry: retryPolicy, refetchInterval: ACCESS_REFRESH_MS, refetchOnWindowFocus: 'always',
  } });
  const mutation = useCreateBatchReservationLink();
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  useRefreshAccessOnDenied(mutation.error, mutation.isError);
  useEffect(() => { setConfirmed(false); }, [q.data?.record.version]);
  const refresh = () => qc.invalidateQueries();
  const clearSelection = () => { setSelected(null); setQuantity(''); setConfirmed(false); setPendingInput(null); setFailure(null); };
  const submit = (data: BatchReservationInput) => {
    setPendingInput(data); setFailure(null); setNotice(null);
    mutation.mutate({ data }, {
      onSuccess: result => {
        clearSelection();
        setNotice(`${result.quantityKg} kg recorded for batch ${result.batchId} and reservation ${result.reservationId}${result.replayed ? ' (existing allocation recovered)' : ''}. Capacity is unchanged.`);
        void refresh();
      },
      onError: e => {
        setFailure(errorMessage(e));
        setConfirmed(false);
        void refresh();
      },
    });
  };
  if (q.isError) return <div role="alert" className="space-y-2">
    <p>{denied ? 'Allocation access refused. Permissions are being refreshed.' : errorMessage(q.error)}</p>
    <Button variant="outline" onClick={() => void q.refetch()}>Retry loading allocations</Button>
    {failure ? <p>{failure} Your entered quantity is retained.</p> : null}
  </div>;
  if (!q.data) return <p role="status">Loading recorded allocations…</p>;
  const view = q.data;
  const current = selected && view.choices.find(c => c.id === selected.id && c.batchKey === selected.batchKey);
  const valid = /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,3})?$/.test(quantity) && /[1-9]/.test(quantity);
  const batchKey = kind === 'batch' ? view.record.batchKey : selected?.batchKey;
  const eligible = view.canLink && current && current.version === selected?.version && !current.reason && batchKey && !q.isFetching;
  return <section aria-label="Recorded batch allocations" className="space-y-3">
    <p className="text-sm">Allocated: {view.record.allocatedKg} kg / limit: {view.record.limitKg ?? 'unknown'} kg / remaining: {view.record.remainingKg ?? 'unknown'} kg</p>
    <p className="text-sm text-muted-foreground">All recorded allocations count, including historical links. Linking does not release capacity, deduct inventory or fulfill orders.</p>
    {view.record.reason ? <p role="status">{view.record.reason}</p> : null}
    {view.hiddenLinks ? <p>Some linked records are outside your access. Their quantities are included in the totals.</p> : null}
    {view.links.length ? <ul className="space-y-2">
      {view.links.map(link => <li key={`${link.reservationId}:${link.batchId}`} className="break-words rounded border p-2 text-sm">
        <p>Batch {link.batchId} / reservation {link.reservationId}: <strong>{link.quantityKg} kg</strong></p>
        <p>Recorded {link.createdAt} / actor {link.createdBy}</p>
        {!link.verified ? <p className="font-semibold">Historical or inconsistent evidence — approval and allocation provenance are not verified.</p> : null}
      </li>)}
    </ul> : <p>No visible links recorded.</p>}
    {notice ? <p role="status">{notice}</p> : null}
    {failure ? <p role="alert" className="text-destructive">{failure}</p> : null}
    <>
      <h3 className="font-semibold">Choose a {kind === 'batch' ? 'reservation' : 'batch'}</h3>
      {!view.canLink ? <p className="text-sm">Choices are read-only. Only active administrators can link eligible records.</p> : null}
      <p className="text-sm">Exact product, line and recorded Asia/Gaza production date must match. Disabled choices explain why they cannot be linked.</p>
      <ul className="max-h-80 space-y-2 overflow-y-auto">
        {view.choices.map(choice => <li key={choice.id} className="rounded border p-2 text-sm">
          <label className="flex items-start gap-2">
            <input type="radio" name={formId} checked={selected?.id === choice.id}
              disabled={!view.canLink || !!choice.reason || mutation.isPending || !!pendingInput}
              onChange={() => { setSelected(choice); setConfirmed(false); }} />
            <span className="min-w-0 break-words">{choice.id} — {choice.product ?? 'product unknown'} / line {choice.lineId ?? 'unknown'} / {choice.date ?? 'date unknown'}
              <span className="block">Remaining {choice.remainingKg ?? 'unknown'} kg</span>
              {choice.reason ? <span className="block text-muted-foreground">{choice.reason}</span> : null}
            </span>
          </label>
        </li>)}
      </ul>
      {!view.choices.length ? <p>No accessible choices on this page.</p> : null}
      <nav aria-label="Allocation choice pages" className="flex items-center gap-3">
        <Button variant="outline" disabled={page <= 1 || mutation.isPending || !!pendingInput} onClick={() => { setPage(p => p - 1); setSelected(null); setConfirmed(false); }}>Previous</Button>
        <span>Page {page} of {Math.max(1, Math.ceil(view.total / view.pageSize))}</span>
        <Button variant="outline" disabled={page * view.pageSize >= view.total || mutation.isPending || !!pendingInput} onClick={() => { setPage(p => p + 1); setSelected(null); setConfirmed(false); }}>Next</Button>
      </nav>
    </>
    {selected ? <div className="space-y-3 rounded border p-3">
      <p className="break-words">Selected: {selected.id}</p>
      {!current || current.reason || current.version !== selected.version ? <p role="alert">The selected choice changed or is no longer eligible. Clear the selection and review before making a new allocation.</p> : null}
      <label className="block" htmlFor={`${formId}-quantity`}>Allocation quantity (kg, up to 3 decimal places)</label>
      <input id={`${formId}-quantity`} className="w-full rounded border bg-background p-2" inputMode="decimal" maxLength={13}
        value={quantity} disabled={mutation.isPending || !!pendingInput}
        onChange={e => { setQuantity(e.target.value); setConfirmed(false); }} />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={confirmed} disabled={mutation.isPending || !!pendingInput} onChange={e => setConfirmed(e.target.checked)} />
        I confirm allocating {quantity || '…'} kg. This link cannot be edited, deleted or topped up.
      </label>
      <div className="flex flex-wrap gap-2">
        {!pendingInput ? <Button disabled={!eligible || !valid || !confirmed || mutation.isPending} onClick={() => {
          if (batchKey && current) submit({ batchKey, reservationId: kind === 'reservation' ? id : selected.id,
            quantityKg: quantity, confirmed: true,
            batchVersion: kind === 'batch' ? view.record.version : selected.version,
            reservationVersion: kind === 'reservation' ? view.record.version : selected.version });
        }}>Confirm allocation</Button> : <Button disabled={mutation.isPending} onClick={() => submit(pendingInput)}>
          {mutation.isPending ? 'Recording…' : 'Retry the same confirmed allocation'}
        </Button>}
        <Button variant="outline" disabled={mutation.isPending} onClick={clearSelection}>Clear selection</Button>
      </div>
      {pendingInput ? <p className="text-sm">If the response was lost, retrying this same request recovers the recorded result without allocating again, even after a batch rename.</p> : null}
    </div> : null}
  </section>;
}
