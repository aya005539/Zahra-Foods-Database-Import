import { useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { useListReservations, useGetReservationPlanningStatus, useCancelReservation, getListReservationsQueryKey, getGetReservationPlanningStatusQueryKey, type ProductionReservation } from '@workspace/api-client-react';
import { ACCESS_REFRESH_MS, errorMessage, isAuthFailure, retryPolicy, useSession } from '@/app/session';
import { ErrorPanel, Quantity, Value, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { Notice } from '@/shared/ui/notice';
import { Button } from '@/components/ui/button';
import { orderHref } from './order-shared';
import { invalidateReservationData, isActiveAdmin } from './plan-builder';
import { BatchAllocationPanel } from './batch-allocation-panel';

const refresh = { retry: retryPolicy, refetchInterval: ACCESS_REFRESH_MS, refetchOnWindowFocus: 'always' as const, staleTime: 0 };

export function PlanningGate() {
  const q = useGetReservationPlanningStatus({ query: { ...refresh, queryKey: getGetReservationPlanningStatusQueryKey() } });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  if (q.isError) return <Notice title="Planning status unavailable" testId="status-planning-error">
    <p role="alert">{denied ? 'Access was refused. Permissions are being refreshed.' : 'Could not load planning status.'}</p>
    {!denied ? <Button variant="outline" className="mt-2 min-h-11" onClick={() => void q.refetch()} data-testid="button-retry-planning">Retry status</Button> : null}
  </Notice>;
  if (!q.data) return <p role="status" className="text-sm">Checking planning status...</p>;
  return <Notice title={q.data.available ? 'Reservation planning available' : 'Admin approval required'} testId="status-planning">
    <p>{q.data.available
      ? 'Use Suggest Production Plan on an order to select schedules, preview, then approve. Capacity is held only after approval.'
      : 'Only active admins can approve plans or create and cancel reservations. Proposed allocations hold no capacity.'}</p>
    {q.data.error ? <p className="mt-1 text-sm text-muted-foreground">{q.data.error}</p> : null}
  </Notice>;
}

export function ReservationsPanel() {
  const [page, setPage] = useState(1);
  const { access } = useSession();
  const admin = isActiveAdmin(access);
  const [notice, setNotice] = useState<string | null>(null);
  const q = useListReservations({ page }, { query: { ...refresh, queryKey: getListReservationsQueryKey({ page }) } });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / Math.max(1, q.data?.pageSize ?? 25)));
  return <section className="space-y-5" aria-label="Production Reservations">
    <PlanningGate />
    {notice ? <p role="status" className="rounded-md border border-border p-3 text-sm" data-testid="status-cancel-success">{notice}</p> : null}
    <p className="text-sm text-muted-foreground">Recorded reservations for accessible lines. Quantities are shown exactly as recorded.</p>
    {q.isError ? <ErrorPanel title={denied ? 'Reservation access refused' : 'Could not load reservations'} testId="status-reservations-error"
      err={denied ? undefined : q.error} onRetry={denied ? undefined : () => void q.refetch()}>
      <p>Reservations are hidden until access and data can be confirmed.</p>
    </ErrorPanel> : !q.data ? <p role="status" aria-busy="true">Loading reservations...</p> :
      q.data.items.length === 0 ? <Notice title={page > 1 ? 'No reservations on this page' : 'No reservations recorded'} testId="status-reservations-empty">
        <p>{page > 1 ? 'This page is beyond the recorded results.' : 'No reservations are recorded within your visible scope.'}</p>
        {page > 1 ? <Button variant="outline" onClick={() => setPage(1)}>Go to first page</Button> : null}
      </Notice> : <>
        <p role="status">{q.data.total} recorded reservations{q.isFetching ? ' / refreshing' : ''}</p>
        <ul className="divide-y rounded-md border bg-card" data-testid="list-reservations">
          {q.data.items.map(r => <li key={r.reservationId} className="space-y-2 p-4" data-testid={`row-reservation-${r.reservationId}`}>
            <p className="break-all text-sm">Reservation {r.reservationId}</p>
            {r.orderAvailable ? <Link className="underline focus-visible:outline" href={orderHref(r.orderId)}>Order {r.orderId} / <Value v={r.customerName} /></Link> :
              <p>Order {r.orderId} / related order unavailable</p>}
            <p>Schedule #{r.scheduleId}{!r.scheduleAvailable ? ' / related schedule unavailable' : ''}</p>
            <p>Line {r.lineId ?? 'not recorded'} / <Value v={r.lineName} /> / <Value v={r.date} /></p>
            <p><Quantity v={r.reservedQtyKg} /> / {r.status}</p>
            <BatchAllocationPanel kind="reservation" id={r.reservationId} />
            {admin && r.canCancel ? <CancelForm r={r} onDone={(m) => setNotice(m)} /> : null}
          </li>)}
        </ul>
        <nav aria-label="Reservation pages" className="flex items-center justify-between gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </nav>
      </>}
  </section>;
}

function CancelForm({ r, onDone }: { r: ProductionReservation; onDone: (msg: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const m = useCancelReservation();
  if (!open) return <Button variant="outline" className="min-h-11" onClick={() => setOpen(true)} data-testid={`button-cancel-${r.reservationId}`}>Cancel reservation</Button>;
  const valid = /\S/.test(reason) && reason.length <= 2000;
  const submit = () => {
    if (!valid || !confirm || m.isPending) return;
    setErr(null);
    m.mutate({ reservationId: encodeURIComponent(r.reservationId), data: { version: r.version, reason } }, {
      onSuccess: (res) => { onDone(`Reservation ${res.reservationId} ${res.replayed ? 'was already cancelled' : 'cancelled'}. Capacity released.`); void invalidateReservationData(qc, r.orderId); },
      onError: (e) => { setErr(isAuthFailure(e) ? 'Access was refused. Permissions are being refreshed.' : errorMessage(e)); void invalidateReservationData(qc, r.orderId); },
    });
  };
  return <div className="space-y-2 rounded-md border border-border p-3">
    <label className="block text-sm">Cancellation reason (required)
      <textarea className="mt-1 block w-full rounded-md border border-input bg-background p-2" maxLength={2000} value={reason}
        onChange={(e) => setReason(e.target.value)} data-testid={`input-cancel-reason-${r.reservationId}`} />
    </label>
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid={`checkbox-cancel-confirm-${r.reservationId}`} />
      I confirm cancelling reservation of <Quantity v={r.reservedQtyKg} />
    </label>
    {err ? <p role="alert" className="text-sm text-destructive">{err}</p> : null}
    <div className="flex flex-wrap gap-2">
      <Button variant="destructive" className="min-h-11" disabled={!valid || !confirm || m.isPending} onClick={submit} data-testid={`button-confirm-cancel-${r.reservationId}`}>{m.isPending ? 'Cancelling...' : 'Confirm cancellation'}</Button>
      <Button variant="ghost" className="min-h-11" disabled={m.isPending} onClick={() => { setOpen(false); setErr(null); }}>Keep reservation</Button>
    </div>
  </div>;
}
