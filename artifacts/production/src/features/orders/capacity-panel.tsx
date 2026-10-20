import { type ReactNode } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import {
  getListCapacityLinesQueryKey,
  getListCapacitySchedulesQueryKey,
  useListCapacityLines,
  useListCapacitySchedules,
  type CapacitySchedule,
  type ListCapacitySchedulesParams,
} from '@workspace/api-client-react';
import { Notice } from '@/shared/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ACCESS_REFRESH_MS, errorStatus, retryPolicy } from '@/app/session';
import { ErrorPanel, focusRing, lineLabel, recorded } from '@/features/batches/batch-shared';

export interface CapacityFilters {
  lineId: number | null;
  date: string;
  page: number;
}

export const EMPTY_CAPACITY_FILTERS: CapacityFilters = { lineId: null, date: '', page: 1 };

const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function isDenied(err: unknown) {
  const s = errorStatus(err);
  return s === 401 || s === 403;
}

function Kg({ v, testId }: { v: string | null; testId: string }) {
  const r = recorded(v);
  if (r === null) return <span className="italic text-muted-foreground" data-testid={testId}>Unknown</span>;
  return (
    <span className="font-mono tabular-nums" data-testid={testId}>
      {r} <span className="text-muted-foreground">kg</span>
    </span>
  );
}

function OverFlag({ s }: { s: CapacitySchedule }) {
  const id = `text-over-${s.scheduleId}`;
  if (s.overCapacity === true) {
    return (
      <span className="inline-flex items-center gap-1 rounded-sm border border-destructive px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-destructive" data-testid={id}>
        <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" /> Over capacity
      </span>
    );
  }
  if (s.overCapacity === false) return <span className="font-mono text-xs uppercase tracking-wider text-muted-foreground" data-testid={id}>Within capacity</span>;
  return <span className="italic text-muted-foreground" data-testid={id}>Unknown</span>;
}

export function CapacityPanel({ filters, onChange }: { filters: CapacityFilters; onChange: (f: CapacityFilters) => void }) {
  const lines = useListCapacityLines({
    query: {
      queryKey: getListCapacityLinesQueryKey(),
      retry: retryPolicy,
      refetchInterval: ACCESS_REFRESH_MS,
      refetchOnWindowFocus: 'always',
      staleTime: 0,
    },
  });

  const dateValid = filters.date === '' || DATE_RE.test(filters.date);
  const params: ListCapacitySchedulesParams = {};
  if (filters.lineId !== null) params.lineId = filters.lineId;
  if (filters.date !== '' && dateValid) params.date = filters.date;
  if (filters.page > 1) params.page = filters.page;

  const q = useListCapacitySchedules(params, {
    query: {
      queryKey: getListCapacitySchedulesQueryKey(params),
      retry: retryPolicy,
      refetchInterval: ACCESS_REFRESH_MS,
      refetchOnWindowFocus: 'always',
      staleTime: 0,
    },
  });

  const filtered = filters.lineId !== null || filters.date !== '';
  const setLine = (v: string) => onChange({ ...filters, lineId: v === '' ? null : Number(v), page: 1 });
  const setDate = (v: string) => onChange({ ...filters, date: v, page: 1 });
  const reset = () => onChange(EMPTY_CAPACITY_FILTERS);
  const goto = (p: number) => onChange({ ...filters, page: p });

  const selectedLineMissing = filters.lineId !== null && lines.data && !lines.data.some((l) => l.id === filters.lineId);

  let body: ReactNode;
  if (q.isError) {
    const denied = isDenied(q.error);
    body = (
      <ErrorPanel
        testId={denied ? 'status-capacity-forbidden' : 'status-capacity-error'}
        title={denied ? 'Access to capacity schedules was refused' : 'Could not load capacity schedules'}
        err={denied ? undefined : q.error}
        onRetry={() => void q.refetch()}
      >
        <p>{denied ? 'You may not have access to production lines. Orders remain available in the Orders tab.' : 'Schedules are hidden until they can be loaded again.'}</p>
      </ErrorPanel>
    );
  } else if (!q.data) {
    body = (
      <div aria-busy="true" className="space-y-3" data-testid="status-capacity-loading">
        <p className="sr-only" role="status">Loading capacity schedules</p>
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
      </div>
    );
  } else {
    const { items, total, pageSize } = q.data;
    const page = filters.page;
    const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
    if (items.length === 0) {
      body = page > 1 && total > 0 ? (
        <Notice title="No schedules on this page" testId="status-capacity-page-empty">
          <p>There are {total} schedules, but page {page} is past the end.</p>
          <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={() => goto(1)} data-testid="button-capacity-first-page">Go to first page</Button>
        </Notice>
      ) : (
        <Notice title={filtered ? 'No schedules match these filters' : 'No schedules recorded'} testId="status-capacity-empty">
          <p>{filtered ? 'No daily production schedule is recorded for the selected line and date. Nothing is assumed in its place.' : 'No daily production schedules are recorded for the lines you can access.'}</p>
          {filtered ? <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={reset} data-testid="button-capacity-empty-reset">Reset filters</Button> : null}
        </Notice>
      );
    } else {
      const from = (page - 1) * pageSize + 1;
      const to = from + items.length - 1;
      body = (
        <div className="space-y-4">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground" role="status" data-testid="text-capacity-range">
            Showing {from}-{to} of {total}{q.isFetching ? ' / refreshing' : ''}
          </p>
          <div className="overflow-x-auto rounded-md border border-card-border bg-card">
            <table className="w-full min-w-[640px] text-sm" data-testid="table-capacity">
              <caption className="sr-only">Daily production schedules, read-only. Quantities in kilograms.</caption>
              <thead className="border-b border-border text-left font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3">Schedule</th>
                  <th scope="col" className="px-4 py-3">Line</th>
                  <th scope="col" className="px-4 py-3">Date</th>
                  <th scope="col" className="px-4 py-3 text-right">Capacity (kg)</th>
                  <th scope="col" className="px-4 py-3 text-right">Committed (kg)</th>
                  <th scope="col" className="px-4 py-3 text-right">Remaining (kg)</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((s) => {
                  const line = lineLabel(s.lineName, s.lineId);
                  const date = recorded(s.date);
                  return (
                    <tr key={s.scheduleId} className={s.overCapacity ? 'bg-destructive/5' : undefined} data-testid={`row-schedule-${s.scheduleId}`}>
                      <td className="px-4 py-3 font-mono tabular-nums" data-testid={`text-schedule-id-${s.scheduleId}`}>#{s.scheduleId}</td>
                      <td className="px-4 py-3" data-testid={`text-line-${s.scheduleId}`}>{line ?? <span className="italic text-muted-foreground">Line not recorded</span>}</td>
                      <td className="px-4 py-3 font-mono tabular-nums" data-testid={`text-date-${s.scheduleId}`}>{date ?? <span className="font-sans italic text-muted-foreground">Date not recorded</span>}</td>
                      <td className="px-4 py-3 text-right"><Kg v={s.capacityKg} testId={`text-capacity-${s.scheduleId}`} /></td>
                      <td className="px-4 py-3 text-right"><Kg v={s.committedKg} testId={`text-committed-${s.scheduleId}`} /></td>
                      <td className={`px-4 py-3 text-right ${s.overCapacity ? 'font-semibold text-destructive' : ''}`}><Kg v={s.remainingKg} testId={`text-remaining-${s.scheduleId}`} /></td>
                      <td className="px-4 py-3"><OverFlag s={s} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <nav aria-label="Schedule pages" className="flex items-center justify-between gap-3">
            <Button type="button" variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => goto(page - 1)} data-testid="button-capacity-prev-page">
              <ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" /> Previous
            </Button>
            <span className="font-mono text-sm" data-testid="text-capacity-page">Page {page} of {pages}</span>
            <Button type="button" variant="outline" className="min-h-11" disabled={page >= pages} onClick={() => goto(page + 1)} data-testid="button-capacity-next-page">
              Next <ChevronRight aria-hidden="true" className="ml-1 h-4 w-4" />
            </Button>
          </nav>
        </div>
      );
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">Read-only view of recorded daily production schedules. Remaining is stored capacity minus stored committed quantity; unknown values are never treated as zero.</p>
      <form className="grid gap-4 rounded-md border border-card-border bg-card p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => e.preventDefault()} aria-label="Capacity filters">
        <div className="space-y-1.5">
          <Label htmlFor="capacity-line">Production line</Label>
          {lines.isError ? (
            <p className="text-sm text-destructive" role="alert" data-testid="status-capacity-lines-error">
              {isDenied(lines.error) ? 'Access to production lines was refused.' : 'Could not load production lines.'}{' '}
              <button type="button" className={`underline ${focusRing}`} onClick={() => void lines.refetch()} data-testid="button-capacity-lines-retry">Retry</button>
            </p>
          ) : (
            <select
              id="capacity-line"
              className={`flex h-11 w-full rounded-md border border-input bg-background px-3 text-base ${focusRing}`}
              value={filters.lineId === null ? '' : String(filters.lineId)}
              onChange={(e) => setLine(e.target.value)}
              disabled={!lines.data}
              aria-busy={!lines.data}
              data-testid="select-capacity-line"
            >
              <option value="">{lines.data ? 'All accessible lines' : 'Loading lines'}</option>
              {selectedLineMissing ? <option value={String(filters.lineId)}>Line {filters.lineId} (no longer accessible)</option> : null}
              {(lines.data ?? []).map((l) => (
                <option key={l.id} value={String(l.id)}>{recorded(l.name) ?? `Line ${l.id} (name not recorded)`}</option>
              ))}
            </select>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="capacity-date">Date</Label>
          <Input
            id="capacity-date"
            type="date"
            className="h-11"
            value={filters.date}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={!dateValid}
            data-testid="input-capacity-date"
          />
          {!dateValid ? <p className="text-sm text-destructive" role="alert">Enter a full date (YYYY-MM-DD).</p> : null}
        </div>
        <Button type="button" variant="outline" className="min-h-11" onClick={reset} disabled={!filtered && filters.page === 1} data-testid="button-capacity-reset">
          <RotateCcw aria-hidden="true" className="mr-2 h-4 w-4" /> Reset
        </Button>
      </form>
      {lines.isError ? <Notice title="Capacity view unavailable"><p>Schedules are hidden until production-line access can be confirmed. Orders remain available.</p></Notice> : body}
    </div>
  );
}
