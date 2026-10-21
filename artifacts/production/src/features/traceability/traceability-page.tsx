import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { Search } from 'lucide-react';
import {
  searchTraceability,
  type AccessContext,
  type TraceSearch,
} from '@/lib/api';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { AccessGate } from '@/app/access-gate';
import { subscribeFinishedLotsChanged } from '@/features/finished-lots/changes';
import { TraceSummaryList } from './trace-summary';
import { IncidentLogger } from './incident-logger';
import { subscribeQualityIncidentsChanged } from './incident-changes';
import { DATE_RANGE_LABEL, TRACE_TZ, rankMatches, type DateRange } from './search-model';
import { ErrorPanel, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { isAuthFailure } from '@/app/session';

export const TRACE_ID_MAX = 200;

export function TraceabilityPage() {
  useDocumentTitle('Traceability search');
  return <AccessGate>{(access) => <Traceability key={JSON.stringify([access.subject,access.version,access.role,access.lines])} access={access} />}</AccessGate>;
}

type State =
  | { kind: 'initial' }
  | { kind: 'loading'; id: string }
  | { kind: 'done'; id: string; data: TraceSearch; refreshing?: boolean; refreshErr?: unknown }
  | { kind: 'error'; id: string; err: unknown };

function Traceability({ access }: { access: AccessContext }) {
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<State>({ kind: 'initial' });
  const [range, setRange] = useState<DateRange>('all');
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const ids = { input: useId(), err: useId() };

  useEffect(() => () => ctrl.current?.abort(), []);

  const run = useCallback((id: string, background = false) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    const mine = ++seq.current;
    // Background refresh keeps the current results mounted so open trees and selections survive.
    setState((s) => background && s.kind === 'done' && s.id === id ? { ...s, refreshing: true, refreshErr: undefined } : { kind: 'loading', id });
    searchTraceability({ id, mode: 'direct' }, { signal: c.signal }).then(
      (data) => {
        if (mine === seq.current && !c.signal.aborted) setState({ kind: 'done', id, data });
      },
      (err) => {
        if (mine !== seq.current || c.signal.aborted) return;
        setState((s) => background && !isAuthFailure(err) && s.kind === 'done' && s.id === id ? { ...s, refreshing: false, refreshErr: err } : { kind: 'error', id, err });
      },
    );
  }, []);

  const trimmed = draft.trim();
  const activeId = state.kind === 'initial' ? null : state.id;
  useEffect(() => {
    if (activeId === null) return;
    const refresh = () => run(activeId, state.kind === 'done');
    const a = subscribeFinishedLotsChanged(refresh);
    const b = subscribeQualityIncidentsChanged(refresh);
    return () => { a(); b(); };
  }, [state.kind, activeId, run]);
  const inputError = touched && trimmed === '' ? 'Enter an ID or name.' : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (trimmed === '' || trimmed.length > TRACE_ID_MAX) return;
    run(trimmed);
  };

  const bgErr = state.kind === 'done' ? state.refreshErr : undefined;
  const denied = useRefreshAccessOnDenied(state.kind === 'error' ? state.err : bgErr ?? null, state.kind === 'error' || bgErr !== undefined);
  const noLines = access.role !== 'admin' && access.lines.length === 0;

  return (
    <div className="mx-auto min-w-0 w-full max-w-5xl space-y-8 [overflow-wrap:anywhere]">
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link href="/production" className={`rounded-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid="link-back-production">
          Production
        </Link>
        <span aria-hidden="true" className="mx-2 text-muted-foreground">/</span>
        <span aria-current="page" className="text-muted-foreground">Traceability</span>
      </nav>
      <PageHeader
        eyebrow="Zahra Foods / Production / Traceability"
        title="Traceability"
      />

      {noLines ? (
        <Notice title="No production line assigned" testId="status-no-lines">
          <p>Traceability results stay hidden until an administrator assigns you to at least one active line.</p>
        </Notice>
      ) : (
        <div className="space-y-8">
          <form onSubmit={submit} role="search" aria-label="Traceability search" noValidate className="rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-trace-search">
            <label htmlFor={ids.input} className="sr-only">Search by lot or batch number, customer name, or product name</label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                id={ids.input}
                value={draft}
                maxLength={TRACE_ID_MAX}
                autoComplete="off"
                spellCheck={false}
                aria-describedby={inputError ? ids.err : undefined}
                aria-invalid={!!inputError}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Search by Lot / Batch No. (e.g., B-0093), Customer Name, or Product Name..."
                data-testid="input-trace-id"
                className={`block min-h-11 w-full flex-1 rounded-md border-2 border-input bg-background px-3 font-mono text-base text-foreground ${focusRing}`}
              />
              <Button type="submit" className="min-h-11" data-testid="button-trace-search" aria-disabled={trimmed === ''}>
                <Search aria-hidden="true" className="mr-2 h-4 w-4" /> Search
              </Button>
            </div>
            {inputError ? (
              <p id={ids.err} role="alert" className="mt-3 text-sm font-semibold text-destructive" data-testid="text-trace-input-error">{inputError}</p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Production date filter" data-testid="group-date-filter">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Production date</span>
              {(Object.keys(DATE_RANGE_LABEL) as DateRange[]).map((r) => (
                <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)} data-testid={`button-date-${r}`}
                  className={`min-h-8 rounded-full border px-3 text-xs font-semibold transition-colors ${range === r ? 'border-primary bg-primary text-primary-foreground' : 'border-card-border bg-background hover:bg-muted'} ${focusRing}`}>
                  {DATE_RANGE_LABEL[r]}
                </button>
              ))}
              <span className="text-xs text-muted-foreground">({TRACE_TZ} days)</span>
            </div>
          </form>

          <IncidentLogger access={access} />

          <div aria-live="polite" aria-busy={state.kind === 'loading' || (state.kind === 'done' && !!state.refreshing)}>
            {state.kind === 'initial' ? null : state.kind === 'loading' ? (
              <div className="space-y-3" data-testid="status-trace-loading">
                <p className="sr-only">Searching for {state.id}</p>
                <Skeleton className="h-8 w-64" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : state.kind === 'error' ? (
              <ErrorPanel
                testId={denied ? 'status-trace-forbidden' : 'status-trace-error'}
                title={denied ? 'Access to traceability was refused' : 'Could not complete the search'}
                err={denied ? undefined : state.err}
                onRetry={denied ? undefined : () => run(state.id)}
              >
                {denied ? (
                  <p>Your permissions may have changed. They are being refreshed now.</p>
                ) : (
                  <p>No results are shown for <span className="font-mono">{state.id}</span> until the search succeeds.</p>
                )}
              </ErrorPanel>
            ) : (
              <>
                {state.refreshing ? <p className="mb-3 text-sm text-muted-foreground" role="status" data-testid="status-trace-refreshing">Refreshing safety statuses...</p> : null}
                {state.refreshErr !== undefined ? (
                  <p role="alert" className="mb-3 text-sm font-semibold text-destructive" data-testid="status-trace-refresh-error">
                    {denied ? 'Access was refused while refreshing. Permissions are being refreshed; results below may be out of date.' : 'Could not refresh these results; statuses below may be out of date.'}{' '}
                    {denied ? null : <button type="button" onClick={() => run(state.id, true)} className={`rounded-sm underline underline-offset-4 ${focusRing}`} data-testid="button-trace-refresh-retry">Retry</button>}
                  </p>
                ) : null}
                <Results data={state.data} range={range} />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Results({ data, range }: { data: TraceSearch; range: DateRange }) {
  const rows = useMemo(() => rankMatches(data, range), [data, range]);
  const hidden = data.matches.length - rows.length;
  return (
    <section aria-labelledby="trace-results-title" className="space-y-5" data-testid="section-trace-results">
      <h2 id="trace-results-title" className="text-xl font-semibold">
        {rows.length === 0 ? 'No match' : `${rows.length} ${rows.length === 1 ? 'match' : 'matches'}`} for{' '}
        <span className="font-mono">{data.query}</span>
        {range !== 'all' ? <span className="ml-2 text-sm font-normal text-muted-foreground">· {DATE_RANGE_LABEL[range]} by production date</span> : null}
      </h2>
      {rows.length === 0 ? (
        <div className="rounded-md border border-dashed border-card-border bg-card px-5 py-6" data-testid="status-trace-empty">
          <p className="font-semibold">Nothing found</p>
          <p className="text-sm text-muted-foreground">
            {hidden > 0
              ? `${hidden} ${hidden === 1 ? 'match is' : 'matches are'} outside ${DATE_RANGE_LABEL[range]} or ${hidden === 1 ? 'has' : 'have'} no recorded production date. Choose All Time to see ${hidden === 1 ? 'it' : 'them'}.`
              : <>No lot, batch, product or customer matches <span className="font-mono">{data.query}</span>.</>}
          </p>
        </div>
      ) : (
        <>
          <TraceSummaryList data={data} rows={rows} />
          {hidden > 0 ? <p className="text-sm text-muted-foreground" data-testid="text-trace-hidden">{hidden} more {hidden === 1 ? 'match' : 'matches'} hidden by the date filter (including unknown production dates).</p> : null}
        </>
      )}
    </section>
  );
}
