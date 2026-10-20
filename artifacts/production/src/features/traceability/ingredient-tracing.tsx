import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Link } from 'wouter';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ChevronRight, Search } from 'lucide-react';
import {
  getTraceRoot,
  lookupTraceRoots,
  type AccessContext,
  type TraceBatch,
  type TraceFinishedLot,
  type TraceRawLot,
  type TraceRootOption,
  type TraceRoots,
  type TraceSearch,
  type TraceWarning,
} from '@/lib/api';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { ErrorPanel, Recorded, Value, focusRing, lineLabel, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';

const MAX = 200;
type Direction = 'forward' | 'backward';
type RootType = TraceRootOption['type'];

const TYPE_LABEL: Record<RootType, string> = {
  raw_lot: 'Raw material lot',
  batch: 'Production batch',
  finished_lot: 'Finished goods lot',
};

type Lookup =
  | { kind: 'initial' }
  | { kind: 'loading'; type: RootType; query: string; page: number }
  | { kind: 'done'; type: RootType; query: string; data: TraceRoots }
  | { kind: 'error'; type: RootType; query: string; page: number; err: unknown };

type Tree =
  | { kind: 'none' }
  | { kind: 'loading'; root: TraceRootOption }
  | { kind: 'done'; root: TraceRootOption; data: TraceSearch }
  | { kind: 'error'; root: TraceRootOption; err: unknown };

function useLatest() {
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const start = useCallback(() => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    const mine = ++seq.current;
    return { signal: c.signal, current: () => mine === seq.current && !c.signal.aborted };
  }, []);
  const cancel = useCallback(() => {
    ctrl.current?.abort();
    ctrl.current = null;
    seq.current++;
  }, []);
  return { start, cancel };
}

function fallbackScope(access: AccessContext) {
  if (access.role === 'admin') return 'Administrator access: all production lines.';
  const names = access.lines.map((l) => l.name).join(', ');
  return `Limited to your assigned lines: ${names}.`;
}

export function IngredientTracing({ access }: { access: AccessContext }) {
  const [direction, setDirection] = useState<Direction>('forward');
  const [backType, setBackType] = useState<'finished_lot' | 'batch'>('finished_lot');
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  const [lookup, setLookup] = useState<Lookup>({ kind: 'initial' });
  const [tree, setTree] = useState<Tree>({ kind: 'none' });
  const lk = useLatest();
  const tr = useLatest();
  const ids = { input: useId(), err: useId(), dir: useId(), type: useId() };
  const treeHeading = useRef<HTMLHeadingElement>(null);

  const rootType: RootType = direction === 'forward' ? 'raw_lot' : backType;

  const resetAll = () => {
    lk.cancel();
    tr.cancel();
    setLookup({ kind: 'initial' });
    setTree({ kind: 'none' });
    setTouched(false);
  };

  const runLookup = useCallback(
    (type: RootType, query: string, page: number) => {
      tr.cancel();
      setTree({ kind: 'none' });
      const r = lk.start();
      setLookup({ kind: 'loading', type, query, page });
      lookupTraceRoots({ type, query, page }, { signal: r.signal }).then(
        (data) => r.current() && setLookup({ kind: 'done', type, query, data }),
        (err) => r.current() && setLookup({ kind: 'error', type, query, page, err }),
      );
    },
    [lk, tr],
  );

  const runTree = useCallback(
    (root: TraceRootOption) => {
      const r = tr.start();
      setTree({ kind: 'loading', root });
      getTraceRoot({ type: root.type, id: root.id }, { signal: r.signal }).then(
        (data) => {
          if (!r.current()) return;
          setTree({ kind: 'done', root, data });
          requestAnimationFrame(() => treeHeading.current?.focus());
        },
        (err) => r.current() && setTree({ kind: 'error', root, err }),
      );
    },
    [tr],
  );

  const trimmed = draft.trim();
  const inputError = touched && trimmed === '' ? 'Enter an ID or name.' : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (trimmed === '' || trimmed.length > MAX) return;
    runLookup(rootType, trimmed, 1);
  };

  const lookupErr = lookup.kind === 'error' ? lookup.err : tree.kind === 'error' ? tree.err : null;
  const denied = useRefreshAccessOnDenied(lookupErr, lookupErr !== null);

  const scope =
    (tree.kind === 'done' && tree.data.scopeNotice) ||
    (lookup.kind === 'done' && lookup.data.scopeNotice) ||
    fallbackScope(access);

  const placeholder =
    direction === 'forward'
      ? 'Ingredient name or raw lot ID...'
      : backType === 'finished_lot'
        ? 'Product name or finished lot ID...'
        : 'Batch ID or product name...';

  const selectedKey = tree.kind === 'none' ? null : `${tree.root.type}:${tree.root.id}`;

  return (
    <div className="space-y-6" data-testid="panel-ingredient-tracing">
      <form onSubmit={submit} role="search" aria-label="Ingredient tracing root search" noValidate className="space-y-4 rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-trace-root">
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
          <fieldset>
            <legend id={ids.dir} className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Direction</legend>
            <Segmented
              label="Direction"
              value={direction}
              onChange={(v) => {
                setDirection(v);
                resetAll();
              }}
              options={[
                { value: 'forward', label: 'Forward', icon: <ArrowRight aria-hidden="true" className="h-4 w-4" />, testId: 'toggle-direction-forward' },
                { value: 'backward', label: 'Backward', icon: <ArrowLeft aria-hidden="true" className="h-4 w-4" />, testId: 'toggle-direction-backward' },
              ]}
            />
          </fieldset>
          {direction === 'backward' ? (
            <fieldset>
              <legend id={ids.type} className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Start from</legend>
              <Segmented
                label="Start from"
                value={backType}
                onChange={(v) => {
                  setBackType(v);
                  resetAll();
                }}
                options={[
                  { value: 'finished_lot', label: 'Finished lot', testId: 'toggle-type-finished' },
                  { value: 'batch', label: 'Batch', testId: 'toggle-type-batch' },
                ]}
              />
            </fieldset>
          ) : (
            <p className="text-sm text-muted-foreground sm:pb-2.5">Start from a raw material lot.</p>
          )}
        </div>
        <label htmlFor={ids.input} className="sr-only">{placeholder.replace('...', '')}</label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id={ids.input}
            value={draft}
            maxLength={MAX}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={inputError ? ids.err : undefined}
            aria-invalid={!!inputError}
            onChange={(e) => {
              setDraft(e.target.value);
              if (lookup.kind !== 'initial' || tree.kind !== 'none') {
                lk.cancel();
                tr.cancel();
                setLookup({ kind: 'initial' });
                setTree({ kind: 'none' });
              }
            }}
            placeholder={placeholder}
            data-testid="input-trace-root"
            className={`block min-h-11 w-full flex-1 rounded-md border-2 border-input bg-background px-3 font-mono text-base text-foreground ${focusRing}`}
          />
          <Button type="submit" className="min-h-11" data-testid="button-trace-root-search" aria-disabled={trimmed === ''}>
            <Search aria-hidden="true" className="mr-2 h-4 w-4" /> Find
          </Button>
        </div>
        {inputError ? (
          <p id={ids.err} role="alert" className="text-sm font-semibold text-destructive" data-testid="text-trace-root-error">{inputError}</p>
        ) : null}
      </form>

      <p className="rounded-md border-l-4 border-l-primary bg-muted px-3 py-2 text-sm" data-testid="text-trace-scope">
        <span className="font-semibold">Scope:</span> {scope}
      </p>

      <div aria-live="polite" aria-busy={lookup.kind === 'loading'}>
        {lookup.kind === 'initial' ? null : lookup.kind === 'loading' ? (
          <div className="space-y-2" data-testid="status-root-loading">
            <p className="sr-only">Looking up {lookup.query}</p>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : lookup.kind === 'error' ? (
          <ErrorPanel
            testId={denied ? 'status-root-forbidden' : 'status-root-error'}
            title={denied ? 'Access to traceability was refused' : 'Could not look up records'}
            err={denied ? undefined : lookup.err}
            onRetry={denied ? undefined : () => runLookup(lookup.type, lookup.query, lookup.page)}
          >
            {denied ? <p>Your permissions may have changed. They are being refreshed now.</p> : <p>No records are shown until the lookup succeeds.</p>}
          </ErrorPanel>
        ) : (
          <RootList
            data={lookup.data}
            query={lookup.query}
            type={lookup.type}
            selectedKey={selectedKey}
            onSelect={runTree}
            onPage={(p) => runLookup(lookup.type, lookup.query, p)}
          />
        )}
      </div>

      <div aria-live="polite" aria-busy={tree.kind === 'loading'}>
        {tree.kind === 'none' ? null : tree.kind === 'loading' ? (
          <div className="space-y-3" data-testid="status-tree-loading">
            <p className="sr-only">Loading trace for {tree.root.id}</p>
            <Skeleton className="h-8 w-72" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="ml-6 h-24 w-[calc(100%-1.5rem)]" />
          </div>
        ) : tree.kind === 'error' ? (
          <ErrorPanel
            testId={denied ? 'status-tree-forbidden' : 'status-tree-error'}
            title={denied ? 'Access to traceability was refused' : 'Could not load the trace'}
            err={denied ? undefined : tree.err}
            onRetry={denied ? undefined : () => runTree(tree.root)}
          >
            {denied ? <p>Your permissions may have changed. They are being refreshed now.</p> : <p>No trace is shown for <span className="font-mono">{tree.root.id}</span> until it loads.</p>}
          </ErrorPanel>
        ) : (
          <TraceTree direction={direction} root={tree.root} data={tree.data} headingRef={treeHeading} />
        )}
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: ReactNode; testId: string }[];
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border-2 border-input bg-background p-1">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => !on && onChange(o.value)}
            data-testid={o.testId}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-sm px-3 text-sm font-semibold transition-colors ${on ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'} ${focusRing}`}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function RootList({
  data,
  query,
  type,
  selectedKey,
  onSelect,
  onPage,
}: {
  data: TraceRoots;
  query: string;
  type: RootType;
  selectedKey: string | null;
  onSelect: (r: TraceRootOption) => void;
  onPage: (p: number) => void;
}) {
  if (data.items.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-card-border bg-card px-5 py-6" data-testid="status-root-empty">
        <p className="font-semibold">{data.page > 1 ? 'No more records' : `No ${TYPE_LABEL[type].toLowerCase()} matches`}</p>
        <p className="text-sm text-muted-foreground">
          Nothing found for <span className="font-mono">{query}</span> on lines you can access.
        </p>
        {data.page > 1 ? (
          <Button variant="outline" className="mt-3" onClick={() => onPage(data.page - 1)} data-testid="button-roots-prev">Previous page</Button>
        ) : null}
      </div>
    );
  }
  return (
    <section aria-labelledby="trace-roots-title" className="space-y-3" data-testid="section-trace-roots">
      <h2 id="trace-roots-title" className="text-lg font-semibold">
        Select a record <span className="font-normal text-muted-foreground">for <span className="font-mono">{query}</span></span>
      </h2>
      <ul className="divide-y divide-border overflow-hidden rounded-md border border-card-border bg-card">
        {data.items.map((r) => {
          const key = `${r.type}:${r.id}`;
          const on = key === selectedKey;
          return (
            <li key={key}>
              <button
                type="button"
                onClick={() => onSelect(r)}
                aria-current={on ? 'true' : undefined}
                data-testid={`button-root-${r.type}-${r.id}`}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted ${on ? 'bg-accent/60 shadow-[inset_4px_0_0_hsl(var(--primary))]' : ''} ${focusRing}`}
              >
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">{TYPE_LABEL[r.type]}</span>
                  <span className="block break-all font-mono font-semibold">{r.id}</span>
                  {r.name || r.detail ? (
                    <span className="block text-sm text-muted-foreground">
                      {r.name ? <span className="text-foreground">{r.name}</span> : null}
                      {r.name && r.detail ? ' / ' : null}
                      {r.detail}
                    </span>
                  ) : null}
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
      {data.page > 1 || data.hasMore ? (
        <nav aria-label="Result pages" className="flex items-center justify-between gap-3">
          <Button variant="outline" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)} data-testid="button-roots-prev">Previous</Button>
          <span className="text-sm text-muted-foreground" data-testid="text-roots-page">Page {data.page}</span>
          <Button variant="outline" disabled={!data.hasMore} onClick={() => onPage(data.page + 1)} data-testid="button-roots-next">Next</Button>
        </nav>
      ) : null}
    </section>
  );
}

/* ---------- Tree ---------- */

function Badges({ items, scope }: { items: TraceWarning[]; scope: string }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={`Warnings for ${scope}`} className="flex flex-wrap gap-1.5" data-testid="list-tree-warnings">
      {items.map((w, i) => (
        <li key={`${w.code}-${i}`} className="inline-flex items-start gap-1.5 rounded-sm border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs font-semibold text-destructive">
          <AlertTriangle aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
          <span><span className="sr-only">Warning: </span>{w.message}</span>
        </li>
      ))}
    </ul>
  );
}

function Unavailable() {
  return (
    <span className="rounded-sm border border-dashed border-muted-foreground px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Unavailable</span>
  );
}

function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Node({ kind, title, accent, children, testId }: { kind: string; title: ReactNode; accent: string; children?: ReactNode; testId: string }) {
  return (
    <div className={`space-y-2 rounded-md border border-card-border border-l-4 ${accent} bg-card p-3 sm:p-4`} data-testid={testId}>
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{kind}</p>
      <div className="flex flex-wrap items-center gap-2 font-mono font-semibold">{title}</div>
      {children}
    </div>
  );
}

function Branch({ label, count, empty, children }: { label: string; count: number; empty: string; children: ReactNode }) {
  return (
    <div className="mt-3 pl-3 sm:pl-6">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" /> {label}
      </p>
      {count === 0 ? (
        <p className="border-l-2 border-dashed border-border pl-3 text-sm italic text-muted-foreground sm:pl-5">{empty}</p>
      ) : (
        <ul className="space-y-3 border-l-2 border-border">
          {children}
        </ul>
      )}
    </div>
  );
}

function Item({ children }: { children: ReactNode }) {
  return (
    <li className="relative pl-3 before:absolute before:left-0 before:top-6 before:h-0.5 before:w-3 before:bg-border sm:pl-5 sm:before:w-5">
      {children}
    </li>
  );
}

function RawNode({ lot, kind = 'Raw material lot' }: { lot: TraceRawLot; kind?: string }) {
  return (
    <Node kind={kind} accent="border-l-chart-2" testId={`tree-rawlot-${lot.id}`} title={<>{lot.id} {!lot.available ? <Unavailable /> : null}</>}>
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <F label="Supplier"><Value v={lot.supplier} /></F>
        <F label="Ingredient"><Value v={lot.ingredient} /></F>
        <F label="Received"><Recorded v={lot.receivedDate} /></F>
        <F label="Expiry"><Recorded v={lot.expiryDate} /></F>
      </dl>
      <Badges items={lot.warnings} scope={`raw lot ${lot.id}`} />
    </Node>
  );
}

function FinishedNode({ lot }: { lot: TraceFinishedLot }) {
  return (
    <Node kind="Finished goods lot" accent="border-l-chart-3" testId={`tree-finishedlot-${lot.id}`} title={<>{lot.id} {!lot.available ? <Unavailable /> : null}</>}>
      <dl className="grid gap-2 sm:grid-cols-3">
        <F label="Product"><Value v={lot.product} /></F>
        <F label="Recorded customer"><Value v={lot.customer} /></F>
        <F label="Recorded ship date"><Recorded v={lot.shipDate} /></F>
      </dl>
      <Badges items={lot.warnings} scope={`finished lot ${lot.id}`} />
    </Node>
  );
}

function BatchNode({ b, children }: { b: TraceBatch; children?: ReactNode }) {
  return (
    <Node
      kind="Production batch"
      accent="border-l-primary"
      testId={`tree-batch-${b.id}`}
      title={
        <Link href={`/production/batches/${encodeURIComponent(b.id)}`} className={`rounded-sm text-primary underline underline-offset-4 ${focusRing}`} data-testid={`link-tree-batch-${b.id}`}>
          {b.id}
        </Link>
      }
    >
      <dl className="grid gap-2 sm:grid-cols-3">
        <F label="Product"><Value v={b.product} /></F>
        <F label="Line"><Value v={lineLabel(b.lineName, b.lineId)} /></F>
        <F label="Produced"><Recorded v={b.producedAt} /></F>
      </dl>
      <Badges items={b.warnings} scope={`batch ${b.id}`} />
      {children}
    </Node>
  );
}

function TraceTree({
  direction,
  root,
  data,
  headingRef,
}: {
  direction: Direction;
  root: TraceRootOption;
  data: TraceSearch;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const m = data.matches[0];
  const fwd = direction === 'forward';
  const heading = (
    <h2 ref={headingRef} tabIndex={-1} id="trace-tree-title" className="flex flex-wrap items-center gap-2 text-xl font-semibold outline-none">
      {fwd ? 'Forward trace' : 'Backward trace'} <span className="break-all font-mono">{root.id}</span>
    </h2>
  );
  if (!m) {
    return (
      <section aria-labelledby="trace-tree-title" className="space-y-2 rounded-md border border-dashed border-card-border bg-card p-5" data-testid="status-tree-empty">
        {heading}
        <p className="text-sm text-muted-foreground">This record is no longer available on lines you can access.</p>
      </section>
    );
  }

  const batchesDown = (batches: TraceBatch[]) =>
    batches.map((b, i) => (
      <Item key={`${b.id}-${i}`}>
        <BatchNode b={b}>
          <Branch label={`Finished goods from ${b.id}`} count={b.finishedLots.length} empty="Not yet recorded.">
            {b.finishedLots.map((l, j) => <Item key={`${l.id}-${j}`}><FinishedNode lot={l} /></Item>)}
          </Branch>
        </BatchNode>
      </Item>
    ));
  const batchesUp = (batches: TraceBatch[]) =>
    batches.map((b, i) => (
      <Item key={`${b.id}-${i}`}>
        <BatchNode b={b}>
          <Branch label={`Ingredient lots in ${b.id}`} count={b.ingredients.length} empty="No ingredient lots recorded.">
            {b.ingredients.map((l, j) => <Item key={`${l.id}-${j}`}><RawNode lot={l} kind="Ingredient lot / supplier" /></Item>)}
          </Branch>
        </BatchNode>
      </Item>
    ));

  let body: ReactNode;
  if (m.type === 'raw_lot' && m.rawLot) {
    body = (
      <>
        <RawNode lot={m.rawLot} kind="Supplier / raw material lot" />
        <Branch label="Production batches" count={m.batches.length} empty="No batches recorded on lines you can access.">
          {batchesDown(m.batches)}
        </Branch>
      </>
    );
  } else if (m.type === 'finished_lot' && m.finishedLot) {
    body = (
      <>
        <FinishedNode lot={m.finishedLot} />
        <Branch label="Source batches" count={m.batches.length} empty="No source batches recorded on lines you can access.">
          {batchesUp(m.batches)}
        </Branch>
      </>
    );
  } else {
    const b = m.batches[0];
    body = <p className="text-sm italic text-muted-foreground">Batch details are not available on lines you can access.</p>;
    if (b) {
      body = (
        <BatchNode b={b}>
          {fwd ? (
            <Branch label="Finished goods" count={b.finishedLots.length} empty="Not yet recorded.">
              {b.finishedLots.map((l, j) => <Item key={`${l.id}-${j}`}><FinishedNode lot={l} /></Item>)}
            </Branch>
          ) : (
            <Branch label="Ingredient lots" count={b.ingredients.length} empty="No ingredient lots recorded.">
              {b.ingredients.map((l, j) => <Item key={`${l.id}-${j}`}><RawNode lot={l} kind="Ingredient lot / supplier" /></Item>)}
            </Branch>
          )}
        </BatchNode>
      );
    }
  }

  return (
    <section aria-labelledby="trace-tree-title" className="space-y-4" data-testid="section-trace-tree">
      {heading}
      <Badges items={m.warnings} scope={root.id} />
      <div className="rounded-md border border-card-border bg-background p-3 sm:p-5">{body}</div>
    </section>
  );
}
