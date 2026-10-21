import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { searchTraceability, type TraceMatch, type TraceSearch } from '@/lib/api';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorPanel, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { TraceGraphView } from './trace-graph';
import { matchTypeLabel } from './trace-summary';
import { selectExactMatch } from './search-model';
import { subscribeQualityIncidentsChanged } from './incident-changes';
import { subscribeFinishedLotsChanged } from '@/features/finished-lots/changes';
import { isAuthFailure } from '@/app/session';

type State = { kind: 'loading' } | { kind: 'done'; data: TraceSearch; refreshErr?: unknown } | { kind: 'error'; err: unknown };

/** Opens the ingredient-mode graph for the selected match only (exact type + id). */
export function FullTreeDialog({ match, trigger, testKey }: { match: TraceMatch; trigger: ReactNode; testKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[94dvh] w-[calc(100vw-1rem)] max-w-6xl overflow-y-auto p-4 sm:p-6" data-testid={`dialog-full-tree-${testKey}`}>
        <DialogHeader className="text-left">
          <DialogTitle>Full trace tree — <span className="font-mono">{match.id}</span></DialogTitle>
          <DialogDescription>{matchTypeLabel(match.type)}. Recorded links only, on lines you can access.</DialogDescription>
        </DialogHeader>
        {open ? <TreeLoader match={match} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function TreeLoader({ match }: { match: TraceMatch }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const ctrl = useRef<AbortController | null>(null);
  const run = useCallback((background = false) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    // Background refresh keeps the graph mounted so the selected node and open details survive.
    setState((s) => background && s.kind === 'done' ? s : { kind: 'loading' });
    searchTraceability({ id: match.id, mode: 'ingredient' }, { signal: c.signal }).then(
      (data) => { if (!c.signal.aborted) setState({ kind: 'done', data: selectExactMatch(data, match.type, match.id) }); },
      (err) => { if (!c.signal.aborted) setState((s) => background && !isAuthFailure(err) && s.kind === 'done' ? { ...s, refreshErr: err } : { kind: 'error', err }); },
    );
  }, [match.id, match.type]);
  useEffect(() => { run(); return () => ctrl.current?.abort(); }, [run]);
  useEffect(() => {
    const refresh = () => run(true);
    const a = subscribeQualityIncidentsChanged(refresh);
    const b = subscribeFinishedLotsChanged(refresh);
    return () => { a(); b(); };
  }, [run]);
  const bgErr = state.kind === 'done' ? state.refreshErr : undefined;
  const bgDenied = useRefreshAccessOnDenied(bgErr ?? null, bgErr !== undefined);
  const denied = useRefreshAccessOnDenied(state.kind === 'error' ? state.err : null, state.kind === 'error');

  if (state.kind === 'loading') return (
    <div className="space-y-2" aria-busy="true" data-testid="status-tree-loading">
      <p className="sr-only" role="status">Loading trace tree</p>
      <Skeleton className="h-16 w-full" /><Skeleton className="h-72 w-full" />
    </div>
  );
  if (state.kind === 'error') return (
    <ErrorPanel testId={denied ? 'status-tree-forbidden' : 'status-tree-error'} title={denied ? 'Access to traceability was refused' : 'Could not load the trace tree'} err={denied ? undefined : state.err} onRetry={denied ? undefined : () => run()}>
      {denied ? <p>Your permissions may have changed. They are being refreshed now.</p> : <p>No tree is shown until it loads.</p>}
    </ErrorPanel>
  );
  if (state.data.matches.length === 0) return (
    <div className="rounded-md border border-dashed border-card-border bg-card px-5 py-6" data-testid="status-tree-empty">
      <p className="font-semibold">Tree not available</p>
      <p className="text-sm text-muted-foreground">The trace for <span className="font-mono">{match.id}</span> did not return this record on lines you can access.</p>
    </div>
  );
  return (
    <>
      {bgErr !== undefined ? (
        <p role="alert" className="mb-3 text-sm font-semibold text-destructive" data-testid="status-tree-refresh-error">
          {bgDenied ? 'Access was refused while refreshing; permissions are being refreshed.' : 'Could not refresh this tree; statuses may be out of date.'}{' '}
          {bgDenied ? null : <button type="button" onClick={() => run(true)} className="underline underline-offset-4">Retry</button>}
        </p>
      ) : null}
      <TraceGraphView data={state.data} testPrefix="tracing" />
    </>
  );
}
