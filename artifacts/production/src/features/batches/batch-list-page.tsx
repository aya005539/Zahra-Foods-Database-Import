import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react';
import {
  getListProductionBatchesQueryKey,
  useListProductionBatches,
  type AccessContext,
  type ListProductionBatchesParams,
} from '@workspace/api-client-react';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { AccessGate } from '@/app/access-gate';
import { ACCESS_REFRESH_MS, retryPolicy } from '@/app/session';
import { Instant, RegistrationBadge } from './registration';
import { EntryTimingBadge } from './entry-timing';
import { ErrorPanel, Missing, Quantity, Recorded, Value, focusRing, lineLabel, useRefreshAccessOnDenied } from './batch-shared';

export function BatchListPage() {
  useDocumentTitle('Batch records');
  return <AccessGate>{(access) => <BatchList access={access} />}</AccessGate>;
}

const FIELDS = ['batchNumber', 'product', 'lineId', 'dateFrom', 'dateTo', 'shift', 'state'] as const;
type Filters = Record<(typeof FIELDS)[number], string>;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function readFilters(search: string): Filters & { page: number } {
  const sp = new URLSearchParams(search);
  const f = Object.fromEntries(FIELDS.map((k) => [k, sp.get(k) ?? ''])) as Filters;
  const p = Number(sp.get('page'));
  return { ...f, page: Number.isInteger(p) && p >= 1 ? p : 1 };
}

function writeSearch(f: Filters, page: number) {
  const sp = new URLSearchParams();
  for (const k of FIELDS) if (f[k].trim() !== '') sp.set(k, f[k].trim());
  if (page > 1) sp.set('page', String(page));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

const inputCls = `block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base text-foreground ${focusRing}`;

function BatchList({ access }: { access: AccessContext }) {
  const search = useSearch();
  const [, navigate] = useLocation();
  const url = useMemo(() => readFilters(search), [search]);
  const lines = access.lines;
  const soleLine = lines.length === 1 ? lines[0] : null;

  // Line in URL only counts if the server still lists it for this user.
  const urlLine = lines.some((l) => String(l.id) === url.lineId) ? url.lineId : '';
  const effectiveLine = soleLine ? String(soleLine.id) : urlLine;
  const invalidLine = !!url.lineId && !lines.some((l) => String(l.id) === url.lineId);

  const [draft, setDraft] = useState<Filters>({ ...url, lineId: effectiveLine });
  useEffect(() => setDraft({ ...url, lineId: effectiveLine }), [url, effectiveLine]);

  const dateError =
    (draft.dateFrom && !DATE_RE.test(draft.dateFrom)) || (draft.dateTo && !DATE_RE.test(draft.dateTo))
      ? 'Dates must be YYYY-MM-DD.'
      : draft.dateFrom && draft.dateTo && draft.dateFrom > draft.dateTo
        ? 'The From date must be on or before the To date.'
        : null;

  const params: ListProductionBatchesParams = { page: url.page };
  if (url.batchNumber.trim()) params.batchNumber = url.batchNumber.trim();
  if (url.product.trim()) params.product = url.product.trim();
  if (effectiveLine) params.lineId = Number(effectiveLine);
  if (url.dateFrom) params.dateFrom = url.dateFrom;
  if (url.dateTo) params.dateTo = url.dateTo;
  if (url.shift.trim()) params.shift = url.shift.trim();
  if (url.state) params.state = url.state as ListProductionBatchesParams['state'];

  const q = useListProductionBatches(params, {
    query: {
      queryKey: getListProductionBatchesQueryKey(params),
      retry: retryPolicy,
      refetchInterval: ACCESS_REFRESH_MS,
      refetchOnWindowFocus: 'always',
      staleTime: 0,
      enabled: (lines.length > 0 || access.role === 'admin') && !invalidLine,
    },
  });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (dateError) return;
    navigate(`/production/batches${writeSearch(draft, 1)}`);
  };
  const clear = () => {
    const empty = { batchNumber: '', product: '', lineId: soleLine ? String(soleLine.id) : '', dateFrom: '', dateTo: '', shift: '', state: '' };
    setDraft(empty);
    navigate(`/production/batches${writeSearch(empty, 1)}`);
  };
  const goPage = (p: number) => navigate(`/production/batches${writeSearch({ ...url, lineId: effectiveLine }, p)}`);

  const ids = { bn: useId(), pr: useId(), ln: useId(), df: useId(), dt: useId(), sh: useId(), de: useId() };
  const detailSearch = writeSearch({ ...url, lineId: effectiveLine }, url.page);

  const header = (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link href="/production" className={`rounded-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid="link-back-production">
          Production
        </Link>
        <span aria-hidden="true" className="mx-2 text-muted-foreground">/</span>
        <span aria-current="page" className="text-muted-foreground">Batch records</span>
      </nav>
      <PageHeader
        eyebrow="Zahra Foods / Production / History"
        title="Batch records"
        description="History of recorded production batches. Legacy values are shown exactly as recorded, as wall-clock text without a timezone. Newly registered batches show times in their recorded timezone."
      />
      {access.canRecord && (lines.length > 0 || access.role === 'admin') ? (
        <Link href="/production/batches/new" className={`inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground ${focusRing}`} data-testid="link-register-batch">
          <Plus aria-hidden="true" className="mr-2 h-4 w-4" /> Register a batch
        </Link>
      ) : null}
    </>
  );

  if (lines.length === 0 && access.role !== 'admin') {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-8">
        {header}
        <Notice title="No production line assigned" testId="status-no-lines">
          <p>Batch records stay hidden until an administrator assigns you to at least one line.</p>
        </Notice>
      </div>
    );
  }

  const data = q.isError ? undefined : q.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8">
      {header}

      <form onSubmit={apply} role="search" aria-label="Filter batch records" className="rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-batch-filters">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="batch-state" className="mb-1 block text-sm font-semibold">Review status</label>
            <select id="batch-state" className={inputCls} value={draft.state} onChange={e=>setDraft({...draft,state:e.target.value})}>
              <option value="">All statuses</option><option value="complete_unapproved">Pending review</option>
              <option value="returned">Returned for correction</option><option value="approved">Approved</option>
              <option value="draft">Draft</option><option value="legacy_unknown">Legacy, state unknown</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.bn} className="mb-1 block text-sm font-semibold">Batch number contains</label>
            <input id={ids.bn} maxLength={150} className={`${inputCls} font-mono`} value={draft.batchNumber} onChange={(e) => setDraft({ ...draft, batchNumber: e.target.value })} data-testid="input-batch-number" placeholder="B-0091" />
          </div>
          <div>
            <label htmlFor={ids.pr} className="mb-1 block text-sm font-semibold">Product contains</label>
            <input id={ids.pr} maxLength={200} className={inputCls} value={draft.product} onChange={(e) => setDraft({ ...draft, product: e.target.value })} data-testid="input-product" />
          </div>
          <div>
            <label htmlFor={ids.ln} className="mb-1 block text-sm font-semibold">Production line</label>
            {soleLine ? (
              <p id={ids.ln} className="flex min-h-11 items-center rounded-md border-2 border-dashed border-input px-3 text-base" data-testid="text-sole-line">{soleLine.name}</p>
            ) : (
              <select id={ids.ln} className={inputCls} value={draft.lineId} onChange={(e) => setDraft({ ...draft, lineId: e.target.value })} data-testid="select-line">
                <option value="">{access.role === 'admin' ? 'All lines' : 'All my lines'}</option>
                {lines.map((l) => (
                  <option key={l.id} value={String(l.id)}>{l.name}</option>
                ))}
              </select>
            )}
          </div>
          <div>
            <label htmlFor={ids.df} className="mb-1 block text-sm font-semibold">Produced from (inclusive)</label>
            <input id={ids.df} type="date" aria-describedby={dateError ? ids.de : undefined} aria-invalid={!!dateError} className={`${inputCls} font-mono`} value={draft.dateFrom} onChange={(e) => setDraft({ ...draft, dateFrom: e.target.value })} data-testid="input-date-from" />
          </div>
          <div>
            <label htmlFor={ids.dt} className="mb-1 block text-sm font-semibold">Produced to (inclusive)</label>
            <input id={ids.dt} type="date" aria-describedby={dateError ? ids.de : undefined} aria-invalid={!!dateError} className={`${inputCls} font-mono`} value={draft.dateTo} onChange={(e) => setDraft({ ...draft, dateTo: e.target.value })} data-testid="input-date-to" />
          </div>
          <div>
            <label htmlFor={ids.sh} className="mb-1 block text-sm font-semibold">Shift (exact match)</label>
            <input id={ids.sh} maxLength={100} className={inputCls} value={draft.shift} onChange={(e) => setDraft({ ...draft, shift: e.target.value })} data-testid="input-shift" />
          </div>
        </div>
        {dateError ? (
          <p id={ids.de} role="alert" className="mt-3 text-sm font-semibold text-destructive" data-testid="text-date-error">{dateError}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="submit" className="min-h-11" data-testid="button-apply-filters" disabled={!!dateError}>
            <Search aria-hidden="true" className="mr-2 h-4 w-4" /> Search
          </Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={clear} data-testid="button-clear-filters">
            <X aria-hidden="true" className="mr-2 h-4 w-4" /> Clear filters
          </Button>
        </div>
      </form>

      {invalidLine ? (
        <Notice title="Production line unavailable" testId="status-filter-line-unavailable">
          <p>The line in this link is not available to your account. Choose an available line or clear filters.</p>
        </Notice>
      ) : q.isError ? (
        <ErrorPanel
          testId={denied ? 'status-batches-forbidden' : 'status-batches-error'}
          title={denied ? 'Access to batch records was refused' : 'Could not load batch records'}
          err={denied ? undefined : q.error}
          onRetry={denied ? undefined : () => void q.refetch()}
        >
          {denied ? <p>Your permissions may have changed. They are being refreshed now.</p> : <p>Records are hidden until they can be loaded again.</p>}
        </ErrorPanel>
      ) : !data ? (
        <div aria-busy="true" className="space-y-3" data-testid="status-batches-loading">
          <p className="sr-only" role="status">Loading batch records</p>
          <Skeleton className="h-5 w-48" />
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14 w-full" />)}
        </div>
      ) : data.items.length === 0 ? (
        <Notice title="No batch records match" testId="status-batches-empty">
          <p>{data.total === 0 && url.page === 1 ? 'Try widening the search or clearing filters.' : 'This page has no records. Go back to the first page.'}</p>
          {url.page > 1 ? (
            <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={() => goPage(1)} data-testid="button-first-page">First page</Button>
          ) : null}
        </Notice>
      ) : (
        <section aria-labelledby="results-title" className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="results-title" className="text-lg font-semibold" data-testid="text-results-count" aria-live="polite">
              {data.total} {data.total === 1 ? 'record' : 'records'}
            </h2>
            <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">Legacy rows: timezone not recorded</p>
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-md border border-card-border bg-card md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b-2 border-foreground/70 font-mono text-xs uppercase tracking-[0.1em] text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3">Batch</th>
                  <th scope="col" className="px-4 py-3">State</th>
                  <th scope="col" className="px-4 py-3">Entry timing</th>
                  <th scope="col" className="px-4 py-3">Product</th>
                  <th scope="col" className="px-4 py-3">Line</th>
                  <th scope="col" className="px-4 py-3">Shift</th>
                  <th scope="col" className="px-4 py-3 text-right">Quantity</th>
                  <th scope="col" className="px-4 py-3">Produced (as recorded)</th>
                  <th scope="col" className="px-4 py-3">Entered (as recorded)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((b) => (
                  <tr key={b.batchId} className="hover:bg-muted/60" data-testid={`row-batch-${b.batchId}`}>
                    <th scope="row" className="px-4 py-3">
                      <Link href={`/production/batches/${encodeURIComponent(b.batchId)}/view${detailSearch}`} className={`rounded-sm font-mono font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid={`link-batch-${b.batchId}`}>
                        {b.batchId}
                      </Link>
                    </th>
                    <td className="px-4 py-3"><RegistrationBadge state={b.registrationState} />{b.missingFields.length ? <p className="mt-1 text-xs text-muted-foreground">Missing: {b.missingFields.join(', ')}</p> : null}</td>
                    <td className="px-4 py-3"><EntryTimingBadge timing={b.entryTiming} /></td>
                    <td className="px-4 py-3"><Value v={b.product} /></td>
                    <td className="px-4 py-3">{lineLabel(b.lineName, b.lineId) ?? <Missing />}</td>
                    <td className="px-4 py-3"><Value v={b.shift} /></td>
                    <td className="px-4 py-3 text-right"><Quantity v={b.quantityKg} /></td>
                    <td className="px-4 py-3">{b.registrationState === 'legacy_unknown' ? <Recorded v={b.producedAt} /> : <Instant iso={b.producedInstant} tz={b.timezone} />}</td>
                    <td className="px-4 py-3">{b.registrationState === 'legacy_unknown' ? <Recorded v={b.enteredAt} /> : <Instant iso={b.enteredInstant} tz={b.timezone} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="space-y-3 md:hidden">
            {data.items.map((b) => (
              <li key={b.batchId}>
                <Link href={`/production/batches/${encodeURIComponent(b.batchId)}/view${detailSearch}`} className={`block rounded-md border border-card-border border-l-4 border-l-primary bg-card p-4 ${focusRing}`} data-testid={`card-batch-${b.batchId}`}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-mono text-base font-semibold text-primary underline underline-offset-4">{b.batchId}</span>
                    <Quantity v={b.quantityKg} />
                  </div>
                  <div className="mt-2"><RegistrationBadge state={b.registrationState} /></div>
                  <div className="mt-2"><span className="sr-only">Entry timing: </span><EntryTimingBadge timing={b.entryTiming} /></div>
                  {b.missingFields.length ? <p className="mt-1 text-xs text-muted-foreground">Missing: {b.missingFields.join(', ')}</p> : null}
                  <p className="mt-1 font-semibold"><Value v={b.product} /></p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <dt className="text-muted-foreground">Line</dt><dd>{lineLabel(b.lineName, b.lineId) ?? <Missing />}</dd>
                    <dt className="text-muted-foreground">Shift</dt><dd><Value v={b.shift} /></dd>
                    <dt className="text-muted-foreground">Produced</dt><dd>{b.registrationState === 'legacy_unknown' ? <Recorded v={b.producedAt} /> : <Instant iso={b.producedInstant} tz={b.timezone} />}</dd>
                    <dt className="text-muted-foreground">Entered</dt><dd>{b.registrationState === 'legacy_unknown' ? <Recorded v={b.enteredAt} /> : <Instant iso={b.enteredInstant} tz={b.timezone} />}</dd>
                  </dl>
                </Link>
              </li>
            ))}
          </ul>

          <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="outline" className="min-h-11" disabled={url.page <= 1} onClick={() => goPage(url.page - 1)} data-testid="button-prev-page">
              <ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" /> Previous
            </Button>
            <p className="font-mono text-sm" data-testid="text-page">Page {data.page} of {totalPages}</p>
            <Button type="button" variant="outline" className="min-h-11" disabled={url.page >= totalPages} onClick={() => goPage(url.page + 1)} data-testid="button-next-page">
              Next <ChevronRight aria-hidden="true" className="ml-1 h-4 w-4" />
            </Button>
          </nav>
        </section>
      )}
    </div>
  );
}
