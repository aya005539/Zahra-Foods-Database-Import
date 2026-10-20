import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { AlertTriangle, ChevronRight, ChevronsDownUp, ChevronsUpDown, Search } from 'lucide-react';
import {
  searchTraceability,
  type AccessContext,
  type TraceBatch,
  type TraceFinishedLot,
  type TraceMatch,
  type TraceRawLot,
  type TraceSearch,
  type TraceWarning,
} from '@/lib/api';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { ErrorPanel, Recorded, Value, focusRing, lineLabel, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';

const MAX = 200;

const TYPE_LABEL: Record<TraceMatch['type'], string> = {
  raw_lot: 'Raw material lot',
  batch: 'Production batch',
  finished_lot: 'Finished goods lot',
};

type State =
  | { kind: 'initial' }
  | { kind: 'loading'; query: string }
  | { kind: 'done'; query: string; data: TraceSearch }
  | { kind: 'error'; query: string; err: unknown };

/* Expand state shared via a set of open node keys. */
type OpenCtl = { isOpen: (k: string) => boolean; toggle: (k: string) => void };

function collectKeys(data: TraceSearch): string[] {
  const keys: string[] = [];
  data.matches.forEach((m, mi) => {
    const mk = `m${mi}`;
    keys.push(mk);
    if (m.rawLot) keys.push(`${mk}/raw`);
    if (m.finishedLot) keys.push(`${mk}/fin`);
    m.batches.forEach((b, bi) => {
      const bk = `${mk}/b${bi}`;
      keys.push(bk);
      b.ingredients.forEach((_, i) => keys.push(`${bk}/i${i}`));
      b.finishedLots.forEach((_, i) => keys.push(`${bk}/f${i}`));
    });
  });
  return keys;
}

function fallbackScope(access: AccessContext) {
  if (access.role === 'admin') return 'Administrator access: all production lines.';
  return `Limited to your assigned lines: ${access.lines.map((l) => l.name).join(', ')}.`;
}

export function IngredientTracing({ access }: { access: AccessContext }) {
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<State>({ kind: 'initial' });
  const [open, setOpen] = useState<Set<string>>(() => new Set());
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
    setOpen(new Set());
    setState({ kind: 'loading', query });
    searchTraceability({ id: query }, { signal: c.signal }).then(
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
  const inputError = touched && trimmed === '' ? 'Enter an ID or name.' : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (trimmed === '' || trimmed.length > MAX) return;
    run(trimmed);
  };

  const denied = useRefreshAccessOnDenied(state.kind === 'error' ? state.err : null, state.kind === 'error');
  const allKeys = useMemo(() => (state.kind === 'done' ? collectKeys(state.data) : []), [state]);

  const ctl: OpenCtl = {
    isOpen: (k) => open.has(k),
    toggle: (k) =>
      setOpen((prev) => {
        const n = new Set(prev);
        if (n.has(k)) n.delete(k);
        else n.add(k);
        return n;
      }),
  };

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
              {state.data.matches.length > 0 ? (
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setOpen(new Set(allKeys))} data-testid="button-expand-all">
                    <ChevronsUpDown aria-hidden="true" className="mr-1.5 h-4 w-4" /> Expand all
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setOpen(new Set())} data-testid="button-collapse-all">
                    <ChevronsDownUp aria-hidden="true" className="mr-1.5 h-4 w-4" /> Collapse all
                  </Button>
                </div>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground" data-testid="text-trace-scope">
              <span className="font-semibold text-foreground">Scope:</span> {state.data.scopeNotice || fallbackScope(access)}
            </p>
            {state.data.matches.length === 0 ? (
              <div className="rounded-md border border-dashed border-card-border bg-card px-5 py-6" data-testid="status-tree-empty">
                <p className="font-semibold">Nothing found</p>
                <p className="text-sm text-muted-foreground">
                  No lot, batch, product, material or customer matches <span className="font-mono">{state.data.query}</span> on lines you can access.
                </p>
              </div>
            ) : (
              <ul className="space-y-3" aria-label="Trace matches">
                {state.data.matches.map((m, i) => (
                  <MatchNode key={`${m.type}-${m.id}-${i}`} m={m} k={`m${i}`} ctl={ctl} />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

/* ---------- Nodes ---------- */

function countWarnings(m: TraceMatch): number {
  let n = m.warnings.length + (m.rawLot?.warnings.length ?? 0) + (m.finishedLot?.warnings.length ?? 0);
  for (const b of m.batches) n += batchWarnings(b);
  return n;
}
function batchWarnings(b: TraceBatch): number {
  let n = b.warnings.length;
  for (const l of b.ingredients) n += l.warnings.length;
  for (const l of b.finishedLots) n += l.warnings.length;
  return n;
}

function Chip({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' | 'type' }) {
  const cls =
    tone === 'warn'
      ? 'border-destructive/40 bg-destructive/10 text-destructive'
      : tone === 'type'
        ? 'border-primary/30 bg-primary/10 text-primary'
        : 'border-border bg-muted text-muted-foreground';
  return <span className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${cls}`}>{children}</span>;
}

function WarnChip({ n }: { n: number }) {
  if (n === 0) return null;
  return (
    <Chip tone="warn">
      <AlertTriangle aria-hidden="true" className="h-3 w-3" />
      {n} {n === 1 ? 'warning' : 'warnings'}
    </Chip>
  );
}

function Collapsible({
  k,
  ctl,
  title,
  badges,
  accent,
  testId,
  children,
}: {
  k: string;
  ctl: OpenCtl;
  title: ReactNode;
  badges: ReactNode;
  accent: string;
  testId: string;
  children: ReactNode;
}) {
  const open = ctl.isOpen(k);
  const panelId = useId();
  return (
    <div className={`rounded-md border border-card-border border-l-4 ${accent} bg-card`} data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => ctl.toggle(k)}
        data-testid={`toggle-${testId}`}
        className={`flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-muted/60 ${focusRing}`}
      >
        <ChevronRight aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block break-all font-mono text-sm font-semibold">{title}</span>
          <span className="flex flex-wrap gap-1.5">{badges}</span>
        </span>
      </button>
      {open ? (
        <div id={panelId} className="space-y-3 border-t border-border px-3 py-3 sm:px-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function Warnings({ items, scope }: { items: TraceWarning[]; scope: string }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={`Warnings for ${scope}`} className="flex flex-wrap gap-1.5" data-testid="list-tree-warnings">
      {items.map((w, i) => (
        <li key={`${w.code}-${i}`} className="inline-flex items-start gap-1.5 rounded-sm border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs font-semibold text-destructive">
          <AlertTriangle aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
          <span><span className="sr-only">Warning: </span>{w.message} <span className="font-mono font-normal opacity-70">({w.code})</span></span>
        </li>
      ))}
    </ul>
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

function Branch({ label, empty, children, count }: { label: string; empty: string; count: number; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label} ({count})</p>
      {count === 0 ? (
        <p className="border-l-2 border-dashed border-border pl-3 text-sm italic text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-2 border-l-2 border-border pl-3 sm:pl-4">{children}</ul>
      )}
    </div>
  );
}

function RawNode({ lot, k, ctl, kind }: { lot: TraceRawLot; k: string; ctl: OpenCtl; kind: string }) {
  return (
    <Collapsible
      k={k}
      ctl={ctl}
      accent="border-l-chart-2"
      testId={`tree-rawlot-${lot.id}`}
      title={lot.id}
      badges={
        <>
          <Chip tone="type">{kind}</Chip>
          {lot.ingredient ? <Chip>{lot.ingredient}</Chip> : null}
          {lot.receivedDate ? <Chip>Rcvd {lot.receivedDate}</Chip> : null}
          {!lot.available ? <Chip>Unavailable</Chip> : null}
          <WarnChip n={lot.warnings.length} />
        </>
      }
    >
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <F label="Supplier"><Value v={lot.supplier} /></F>
        <F label="Ingredient"><Value v={lot.ingredient} /></F>
        <F label="Received"><Recorded v={lot.receivedDate} /></F>
        <F label="Expiry"><Recorded v={lot.expiryDate} /></F>
      </dl>
      <Warnings items={lot.warnings} scope={`raw lot ${lot.id}`} />
    </Collapsible>
  );
}

function FinishedNode({ lot, k, ctl }: { lot: TraceFinishedLot; k: string; ctl: OpenCtl }) {
  return (
    <Collapsible
      k={k}
      ctl={ctl}
      accent="border-l-chart-3"
      testId={`tree-finishedlot-${lot.id}`}
      title={lot.id}
      badges={
        <>
          <Chip tone="type">Finished lot</Chip>
          {lot.customer ? <Chip>{lot.customer}</Chip> : null}
          {lot.shipDate ? <Chip>Shipped {lot.shipDate}</Chip> : null}
          {!lot.available ? <Chip>Unavailable</Chip> : null}
          <WarnChip n={lot.warnings.length} />
        </>
      }
    >
      <dl className="grid gap-2 sm:grid-cols-3">
        <F label="Product"><Value v={lot.product} /></F>
        <F label="Recorded customer"><Value v={lot.customer} /></F>
        <F label="Recorded ship date"><Recorded v={lot.shipDate} /></F>
      </dl>
      <Warnings items={lot.warnings} scope={`finished lot ${lot.id}`} />
    </Collapsible>
  );
}

function BatchNode({ b, k, ctl }: { b: TraceBatch; k: string; ctl: OpenCtl }) {
  const line = lineLabel(b.lineName, b.lineId);
  return (
    <Collapsible
      k={k}
      ctl={ctl}
      accent="border-l-primary"
      testId={`tree-batch-${b.id}`}
      title={b.id}
      badges={
        <>
          <Chip tone="type">Batch</Chip>
          {b.lineName || b.lineId != null ? <Chip>{line}</Chip> : null}
          {b.producedAt ? <Chip>{b.producedAt}</Chip> : null}
          <Chip>{b.ingredients.length} in / {b.finishedLots.length} out</Chip>
          <WarnChip n={batchWarnings(b)} />
        </>
      }
    >
      <dl className="grid gap-2 sm:grid-cols-3">
        <F label="Product"><Value v={b.product} /></F>
        <F label="Line"><Value v={line} /></F>
        <F label="Produced"><Recorded v={b.producedAt} /></F>
      </dl>
      <Link href={`/production/batches/${encodeURIComponent(b.id)}`} className={`inline-block rounded-sm text-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid={`link-tree-batch-${b.id}`}>
        Open batch {b.id}
      </Link>
      <Warnings items={b.warnings} scope={`batch ${b.id}`} />
      <Branch label="Ingredient lots in" count={b.ingredients.length} empty="No ingredient lots recorded.">
        {b.ingredients.map((l, i) => (
          <li key={`${l.id}-${i}`}><RawNode lot={l} k={`${k}/i${i}`} ctl={ctl} kind="Ingredient lot" /></li>
        ))}
      </Branch>
      <Branch label="Finished lots out" count={b.finishedLots.length} empty="Not yet recorded.">
        {b.finishedLots.map((l, i) => (
          <li key={`${l.id}-${i}`}><FinishedNode lot={l} k={`${k}/f${i}`} ctl={ctl} /></li>
        ))}
      </Branch>
    </Collapsible>
  );
}

function MatchNode({ m, k, ctl }: { m: TraceMatch; k: string; ctl: OpenCtl }) {
  return (
    <li>
      <Collapsible
        k={k}
        ctl={ctl}
        accent="border-l-primary"
        testId={`trace-match-${m.type}-${m.id}`}
        title={<span className="text-base">{m.id}</span>}
        badges={
          <>
            <Chip tone="type">{TYPE_LABEL[m.type] ?? m.type}</Chip>
            <Chip>{m.batches.length} {m.batches.length === 1 ? 'batch' : 'batches'}</Chip>
            <WarnChip n={countWarnings(m)} />
          </>
        }
      >
        <Warnings items={m.warnings} scope={`match ${m.id}`} />
        {m.rawLot ? <RawNode lot={m.rawLot} k={`${k}/raw`} ctl={ctl} kind="Raw material lot" /> : null}
        {m.finishedLot ? <FinishedNode lot={m.finishedLot} k={`${k}/fin`} ctl={ctl} /> : null}
        <Branch label="Linked batches" count={m.batches.length} empty="No linked batches recorded on lines you can access.">
          {m.batches.map((b, i) => (
            <li key={`${b.id}-${i}`}><BatchNode b={b} k={`${k}/b${i}`} ctl={ctl} /></li>
          ))}
        </Branch>
      </Collapsible>
    </li>
  );
}
