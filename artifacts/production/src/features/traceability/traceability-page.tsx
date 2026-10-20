import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { IngredientTracing } from './ingredient-tracing';
import { subscribeFinishedLotsChanged } from '@/features/finished-lots/changes';
import { TraceGraphView } from './trace-graph';
import { ErrorPanel, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';

export const TRACE_ID_MAX = 200;

export function TraceabilityPage() {
  useDocumentTitle('Traceability search');
  return <AccessGate>{(access) => <Traceability key={JSON.stringify([access.subject,access.version,access.role,access.lines])} access={access} />}</AccessGate>;
}

type State =
  | { kind: 'initial' }
  | { kind: 'loading'; id: string }
  | { kind: 'done'; id: string; data: TraceSearch }
  | { kind: 'error'; id: string; err: unknown };

function Traceability({ access }: { access: AccessContext }) {
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<State>({ kind: 'initial' });
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const ids = { input: useId(), err: useId() };

  useEffect(() => () => ctrl.current?.abort(), []);

  const run = useCallback((id: string) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    const mine = ++seq.current;
    setState({ kind: 'loading', id });
    searchTraceability({ id }, { signal: c.signal }).then(
      (data) => {
        if (mine === seq.current && !c.signal.aborted) setState({ kind: 'done', id, data });
      },
      (err) => {
        if (mine === seq.current && !c.signal.aborted) setState({ kind: 'error', id, err });
      },
    );
  }, []);

  const trimmed = draft.trim();
  useEffect(() => subscribeFinishedLotsChanged(() => {
    if (state.kind !== 'initial') run(state.id);
  }), [state, run]);
  const inputError = touched && trimmed === '' ? 'Enter an ID or name.' : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (trimmed === '' || trimmed.length > TRACE_ID_MAX) return;
    run(trimmed);
  };

  const denied = useRefreshAccessOnDenied(state.kind === 'error' ? state.err : null, state.kind === 'error');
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
        description={<span aria-current="step" className="inline-flex flex-wrap items-center gap-3 rounded-md border-2 border-primary px-3 py-2 font-semibold text-foreground"><span>Task 5 — Traceability / Recall</span><span className="rounded border border-current px-2 text-sm">Current</span></span>}
      />

      {noLines ? (
        <Notice title="No production line assigned" testId="status-no-lines">
          <p>Traceability results stay hidden until an administrator assigns you to at least one active line.</p>
        </Notice>
      ) : (
        <Tabs defaultValue="search" className="space-y-6">
          <TabsList aria-label="Traceability views" className="h-auto w-full justify-start sm:w-auto" data-testid="tabs-traceability">
            <TabsTrigger value="search" className={`min-h-10 flex-1 px-4 font-semibold sm:flex-none ${focusRing}`} data-testid="tab-unified-search">Unified Search</TabsTrigger>
            <TabsTrigger value="tracing" className={`min-h-10 flex-1 px-4 font-semibold sm:flex-none ${focusRing}`} data-testid="tab-ingredient-tracing">Ingredient Tracing</TabsTrigger>
          </TabsList>
          <TabsContent value="tracing" className="mt-0">
            <IngredientTracing access={access} />
          </TabsContent>
          <TabsContent value="search" forceMount className="mt-0 space-y-8 data-[state=inactive]:hidden">
          <form onSubmit={submit} role="search" aria-label="Traceability search" noValidate className="rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-trace-search">
            <label htmlFor={ids.input} className="sr-only">Search by ID or name</label>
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
                placeholder="Search by ID, material name, product name, or customer..."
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
          </form>

          <div aria-live="polite" aria-busy={state.kind === 'loading'}>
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
              <Results data={state.data} />
            )}
          </div>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

function Results({ data }: { data: TraceSearch }) {
  return (
    <section aria-labelledby="trace-results-title" className="space-y-5" data-testid="section-trace-results">
      <h2 id="trace-results-title" className="text-xl font-semibold">
        {data.matches.length === 0 ? 'No match' : `${data.matches.length} ${data.matches.length === 1 ? 'match' : 'matches'}`} for{' '}
        <span className="font-mono">{data.query}</span>
      </h2>
      {data.matches.length === 0 ? (
        <div className="rounded-md border border-dashed border-card-border bg-card px-5 py-6" data-testid="status-trace-empty">
          <p className="font-semibold">Nothing found</p>
          <p className="text-sm text-muted-foreground">No lot, batch, product, material or customer matches <span className="font-mono">{data.query}</span>.</p>
        </div>
      ) : (
        <TraceGraphView data={data} testPrefix="search" />
      )}
    </section>
  );
}

