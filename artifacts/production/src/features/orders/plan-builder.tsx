import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetOrderQueryKey, getGetReservationDemandQueryKey, getListCapacitySchedulesQueryKey, getListOrdersQueryKey,
  getListReservationsQueryKey, useApproveReservationPlan, useGetReservationDemand, useListCapacitySchedules,
  usePreviewReservationPlan, type Order, type ReservationApproval, type ReservationPlanInput, type ReservationPlanPreview,
} from '@workspace/api-client-react';
import { ACCESS_REFRESH_MS, errorMessage, isAuthFailure, retryPolicy, useSession } from '@/app/session';
import { ErrorPanel, Quantity, Value, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { Notice } from '@/shared/ui/notice';
import { Button } from '@/components/ui/button';

const refresh = { retry: retryPolicy, refetchInterval: ACCESS_REFRESH_MS, refetchOnWindowFocus: 'always' as const, staleTime: 0 };
const QTY_RE = /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,3})?$/;

export function isActiveAdmin(access: { active: boolean; role: string | null } | undefined) {
  return !!access && access.active && access.role === 'admin';
}

/** Exact decimal to integer grams (3 dp), no float math. */
export function toMilli(s: string): bigint | null {
  if (!/^[0-9]+(?:\.[0-9]+)?$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  if (f.length > 3 && /[1-9]/.test(f.slice(3))) return null;
  return BigInt(i) * 1000n + BigInt((f + '000').slice(0, 3));
}

export function invalidateReservationData(qc: ReturnType<typeof useQueryClient>, orderId?: string) {
  const keys = [getListReservationsQueryKey(), getListOrdersQueryKey(), getListCapacitySchedulesQueryKey()];
  const ps = keys.map((queryKey) => qc.invalidateQueries({ queryKey }));
  if (orderId) {
    const enc = encodeURIComponent(orderId);
    ps.push(qc.invalidateQueries({ queryKey: getGetReservationDemandQueryKey(enc) }));
    ps.push(qc.invalidateQueries({ queryKey: getGetOrderQueryKey(enc) }));
  } else {
    ps.push(qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && (q.queryKey[0].startsWith('/api/reservation-plans/orders/') || q.queryKey[0].startsWith('/api/orders/')) }));
  }
  return Promise.all(ps);
}

interface Row { scheduleId: string; quantityKg: string }

export function SuggestPlan({ order }: { order: Order }) {
  const { access } = useSession();
  if (!isActiveAdmin(access)) return null;
  return <details className="px-5 pb-4 sm:px-6" data-testid={`details-plan-${order.orderId}`}>
    <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold underline focus-visible:outline">Suggest Production Plan</summary>
    <PlanBuilder order={order} />
  </details>;
}

function PlanBuilder({ order }: { order: Order }) {
  const qc = useQueryClient();
  const enc = encodeURIComponent(order.orderId);
  const demand = useGetReservationDemand(enc, { query: { ...refresh, queryKey: getGetReservationDemandQueryKey(enc) } });
  const demandDenied = useRefreshAccessOnDenied(demand.error, demand.isError);
  const [rows, setRows] = useState<Row[]>([{ scheduleId: '', quantityKg: '' }]);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [preview, setPreview] = useState<ReservationPlanPreview | null>(null);
  const [previewInput, setPreviewInput] = useState<ReservationPlanInput | null>(null);
  const [approved, setApproved] = useState<ReservationApproval | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [schedPage, setSchedPage] = useState(1);
  const schedParams = { page: schedPage };
  const scheds = useListCapacitySchedules(schedParams, { query: { ...refresh, queryKey: getListCapacitySchedulesQueryKey(schedParams) } });
  const schedDenied = useRefreshAccessOnDenied(scheds.error, scheds.isError);
  const previewM = usePreviewReservationPlan();
  const approveM = useApproveReservationPlan();
  const busy = previewM.isPending || approveM.isPending;

  const edit = (next: Row[]) => { setRows(next); setPreview(null); setPreviewInput(null); setErr(null); };
  const newProposal = () => { edit([{ scheduleId: '', quantityKg: '' }]); setRequestKey(crypto.randomUUID()); setApproved(null); };

  if (demand.isError) return <ErrorPanel testId="status-demand-error" title={demandDenied ? 'Planning access refused' : 'Could not load order demand'}
    err={demandDenied ? undefined : demand.error} onRetry={demandDenied ? undefined : () => void demand.refetch()}>
    <p>Planning is hidden until order demand can be confirmed.</p></ErrorPanel>;
  if (!demand.data) return <p role="status" aria-busy="true" className="text-sm">Loading order demand...</p>;
  const d = demand.data;
  const outstanding = d.outstandingKg !== null ? toMilli(d.outstandingKg) : null;

  const summary = <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4" data-testid={`text-demand-${order.orderId}`}>
    <div><dt className="text-muted-foreground">Requested</dt><dd><Quantity v={d.requestedKg} /></dd></div>
    <div><dt className="text-muted-foreground">Reserved</dt><dd><Quantity v={d.reservedKg} /></dd></div>
    <div><dt className="text-muted-foreground">Outstanding</dt><dd><Quantity v={d.outstandingKg} /></dd></div>
    <div><dt className="text-muted-foreground">Order version</dt><dd className="font-mono">{d.version}</dd></div>
  </dl>;

  if (approved) return <div className="space-y-3 pt-2">
    <Notice title={approved.replayed ? 'Plan was already approved' : 'Plan approved: capacity reserved'} testId="status-plan-approved">
      <p>Reservations created: {approved.reservationIds.join(', ')}. Capacity is now held for these allocations.</p>
    </Notice>
    {summary}
    <Button type="button" variant="outline" className="min-h-11" onClick={newProposal} data-testid="button-new-proposal">Start a new proposal</Button>
  </div>;

  if (!d.eligible || outstanding === null || outstanding <= 0n) return <div className="space-y-3 pt-2">{summary}
    <Notice title="Not eligible for planning" testId="status-plan-ineligible"><p>This order has no outstanding quantity eligible for reservation.</p></Notice></div>;

  const validation: string | null = (() => {
    let total = 0n;
    const seen = new Set<string>();
    for (const r of rows) {
      if (!r.scheduleId) return 'Select a schedule for every allocation.';
      if (seen.has(r.scheduleId)) return 'Each schedule may appear only once.';
      seen.add(r.scheduleId);
      if (!QTY_RE.test(r.quantityKg)) return 'Quantities must be exact decimals with up to 3 decimal places.';
      const m = toMilli(r.quantityKg)!;
      if (m <= 0n) return 'Quantities must be greater than zero.';
      total += m;
    }
    if (total > outstanding) return `Total allocation exceeds outstanding ${d.outstandingKg} kg.`;
    return null;
  })();

  const input = (): ReservationPlanInput => ({ orderId: order.orderId, orderVersion: d.version, requestKey,
    allocations: rows.map((r) => ({ scheduleId: Number(r.scheduleId), quantityKg: r.quantityKg })) });

  const onFail = (e: unknown) => {
    if (isAuthFailure(e)) { setPreview(null); setPreviewInput(null); }
    setErr(isAuthFailure(e) ? 'Access was refused. Permissions are being refreshed; nothing was reserved.' : errorMessage(e));
    if ((e as { status?: number })?.status === 409) { setPreview(null); setPreviewInput(null); void invalidateReservationData(qc, order.orderId); }
  };
  const doPreview = () => {
    if (validation || busy) return;
    const inp = input();
    setErr(null);
    previewM.mutate({ data: inp }, { onSuccess: (p) => { setPreview(p); setPreviewInput(inp); }, onError: onFail });
  };
  const doApprove = () => {
    if (!previewInput || busy) return;
    setErr(null);
    approveM.mutate({ data: previewInput }, {
      onSuccess: (a) => { setApproved(a); setPreview(null); setPreviewInput(null); void invalidateReservationData(qc, order.orderId); },
      onError: (e) => { onFail(e); if ((e as { status?: number })?.status === 409) setErr(`${errorMessage(e)} Data changed: review and preview again.`); },
    });
  };

  const items = scheds.data?.items ?? [];
  const pages = Math.max(1, Math.ceil((scheds.data?.total ?? 0) / Math.max(1, scheds.data?.pageSize ?? 1)));
  return <div className="space-y-4 pt-2">
    {summary}
    <p className="text-sm text-muted-foreground">Admin-selected proposal. Choose recorded capacity schedules and quantities. Nothing is held until you approve; the server rechecks capacity and order version on approval.</p>
    {scheds.isError ? <ErrorPanel testId="status-plan-schedules-error" title={schedDenied ? 'Schedule access refused' : 'Could not load schedules'}
      err={schedDenied ? undefined : scheds.error} onRetry={schedDenied ? undefined : () => void scheds.refetch()}><p>Schedules are hidden until they load.</p></ErrorPanel>
      : !scheds.data ? <p role="status" aria-busy="true" className="text-sm">Loading schedules...</p> : <>
      <fieldset className="space-y-3" disabled={busy}>
        <legend className="text-sm font-semibold">Allocations</legend>
        {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
          <label className="text-sm">Schedule
            <select className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-2" value={r.scheduleId}
              onChange={(e) => edit(rows.map((x, j) => j === i ? { ...x, scheduleId: e.target.value } : x))} data-testid={`select-schedule-${i}`}>
              <option value="">Select a schedule</option>
              {r.scheduleId && !items.some((s) => String(s.scheduleId) === r.scheduleId) ? <option value={r.scheduleId}>#{r.scheduleId} (other page)</option> : null}
              {items.map((s) => <option key={s.scheduleId} value={s.scheduleId}>
                #{s.scheduleId} / {s.lineName ?? `Line ${s.lineId ?? 'not recorded'}`} / {s.date ?? 'date not recorded'} / remaining {s.remainingKg ?? 'not recorded'} kg
              </option>)}
            </select>
          </label>
          <label className="text-sm">Quantity (kg)
            <input inputMode="decimal" className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-2 font-mono" value={r.quantityKg}
              onChange={(e) => edit(rows.map((x, j) => j === i ? { ...x, quantityKg: e.target.value.trim() } : x))} data-testid={`input-quantity-${i}`} />
          </label>
          <Button type="button" variant="outline" className="min-h-11" disabled={rows.length <= 1} onClick={() => edit(rows.filter((_, j) => j !== i))} data-testid={`button-remove-allocation-${i}`}>Remove</Button>
        </div>)}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="min-h-11" disabled={rows.length >= 50} onClick={() => edit([...rows, { scheduleId: '', quantityKg: '' }])} data-testid="button-add-allocation">Add schedule</Button>
          <span className="text-xs text-muted-foreground">Schedule page {schedPage} of {pages}</span>
          <Button type="button" variant="ghost" className="min-h-11" disabled={schedPage <= 1} onClick={() => setSchedPage(schedPage - 1)} data-testid="button-schedules-prev">Previous schedules</Button>
          <Button type="button" variant="ghost" className="min-h-11" disabled={schedPage >= pages} onClick={() => setSchedPage(schedPage + 1)} data-testid="button-schedules-next">More schedules</Button>
        </div>
      </fieldset>
      {validation ? <p className="text-sm text-muted-foreground" data-testid="text-plan-validation">{validation}</p> : null}
      <Button type="button" className="min-h-11" disabled={!!validation || busy} onClick={doPreview} data-testid="button-preview-plan">
        {previewM.isPending ? 'Previewing...' : 'Preview plan'}
      </Button>
    </>}
    {err ? <p role="alert" className="text-sm text-destructive" data-testid="text-plan-error">{err}</p> : null}
    {preview ? <div className="space-y-3 rounded-md border border-border p-3" data-testid="panel-plan-preview">
      <p className="text-sm font-semibold">Preview for order version {preview.orderVersion}: total <Quantity v={preview.totalKg} /> (not yet held)</p>
      <ul className="space-y-1 text-sm">
        {preview.allocations.map((a) => <li key={a.scheduleId} data-testid={`row-preview-${a.scheduleId}`}>
          #{a.scheduleId} / Line {a.lineId} <Value v={a.lineName} /> / {a.date}: <Quantity v={a.quantityKg} />; remaining <Quantity v={a.remainingBeforeKg} /> to <Quantity v={a.remainingAfterKg} />
        </li>)}
      </ul>
      <Button type="button" className="min-h-11" disabled={busy} onClick={doApprove} data-testid="button-approve-plan">
        {approveM.isPending ? 'Approving...' : 'Approve plan and reserve capacity'}
      </Button>
    </div> : null}
  </div>;
}
