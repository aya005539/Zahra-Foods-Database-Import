import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { subscribeFinishedLotsChanged } from '@/features/finished-lots/changes';
import { searchTraceability, type AccessContext, type TraceSearch } from '@/lib/api';
import { TraceGraphView } from './trace-graph';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { ErrorPanel, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';

const MAX = 200;

type State =
  | { kind: 'initial' }
  | { kind: 'loading'; query: string }
  | { kind: 'done'; query: string; data: TraceSearch }
  | { kind: 'error'; query: string; err: unknown };

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function IngredientTracing(_props: { access: AccessContext }) {
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<State>({ kind: 'initial' });
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const ids = { input: useId(), err: useId() };
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  const run = useCallback((query: string) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    const mine = ++seq.current;
    setState({ kind: 'loading', query });
    searchTraceability({ id: query, mode: 'ingredient' }, { signal: c.signal }).then(
      (data) => {
        if (mine !== seq.current || c.signal.aborted) return;
        setState({ kind: 'done', query, data });
        requestAnimationFrame(() => heading.current?.focus());
      },
      (err) => {
        if (mine === seq.current && !c.signal.aborted) setState({ kind: 'error', query, err });
      },
    );
  }, []);

  const trimmed = draft.trim();
  useEffect(() => subscribeFinishedLotsChanged(() => {
    if (state.kind !== 'initial') run(state.query);
  }), [state, run]);
  const inputError = touched && trimmed === '' ? 'Enter an ID or name.' : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (trimmed === '' || trimmed.length > MAX) return;
    run(trimmed);
  };

  const denied = useRefreshAccessOnDenied(state.kind === 'error' ? state.err : null, state.kind === 'error');
  return (
    <div className="space-y-6" data-testid="panel-ingredient-tracing">
      <form onSubmit={submit} role="search" aria-label="Ingredient tracing search" noValidate className="rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-trace-root">
        <label htmlFor={ids.input} className="sr-only">Search by ID, material name, product name, or customer</label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id={ids.input}
            value={draft}
            maxLength={MAX}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={inputError ? ids.err : undefined}
            aria-invalid={!!inputError}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search by ID, material name, product name, or customer..."
            data-testid="input-trace-root"
            className={`block min-h-11 w-full flex-1 rounded-md border-2 border-input bg-background px-3 font-mono text-base text-foreground ${focusRing}`}
          />
          <Button type="submit" className="min-h-11" data-testid="button-trace-root-search" aria-disabled={trimmed === ''}>
            <Search aria-hidden="true" className="mr-2 h-4 w-4" /> Trace
          </Button>
        </div>
        {inputError ? (
          <p id={ids.err} role="alert" className="mt-3 text-sm font-semibold text-destructive" data-testid="text-trace-root-error">{inputError}</p>
        ) : null}
      </form>

      <div aria-live="polite" aria-busy={state.kind === 'loading'}>
        {state.kind === 'initial' ? null : state.kind === 'loading' ? (
          <div className="space-y-2" data-testid="status-tree-loading">
            <p className="sr-only">Tracing {state.query}</p>
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="ml-6 h-12 w-[calc(100%-1.5rem)]" />
            <Skeleton className="ml-6 h-12 w-[calc(100%-1.5rem)]" />
          </div>
        ) : state.kind === 'error' ? (
          <ErrorPanel
            testId={denied ? 'status-tree-forbidden' : 'status-tree-error'}
            title={denied ? 'Access to traceability was refused' : 'Could not load the trace'}
            err={denied ? undefined : state.err}
            onRetry={denied ? undefined : () => run(state.query)}
          >
            {denied ? <p>Your permissions may have changed. They are being refreshed now.</p> : <p>No trace is shown for <span className="font-mono">{state.query}</span> until it loads.</p>}
          </ErrorPanel>
        ) : (
          <section aria-labelledby="trace-tree-title" className="space-y-4" data-testid="section-trace-tree">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 ref={heading} tabIndex={-1} id="trace-tree-title" className="text-xl font-semibold outline-none">
                {state.data.matches.length === 0 ? 'No match' : `${state.data.matches.length} ${state.data.matches.length === 1 ? 'match' : 'matches'}`} for{' '}
                <span className="break-all font-mono">{state.data.query}</span>
              </h2>
            </div>
            {state.data.matches.length === 0 ? (
              <div className="rounded-md border border-dashed border-card-border bg-card px-5 py-6" data-testid="status-tree-empty">
                <p className="font-semibold">Nothing found</p>
                <p className="text-sm text-muted-foreground">
                  No lot, batch, product, material or customer matches <span className="font-mono">{state.data.query}</span> on lines you can access.
                </p>
              </div>
            ) : (
              <TraceGraphView data={state.data} testPrefix="tracing" />
            )}
          </section>
        )}
      </div>
    </div>
  );
}

