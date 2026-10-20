import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { AlertTriangle, Search } from 'lucide-react';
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
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { AccessGate } from '@/app/access-gate';
import { ErrorPanel, Recorded, Value, focusRing, lineLabel, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';

export const TRACE_ID_MAX = 200;

export function TraceabilityPage() {
  useDocumentTitle('Traceability search');
  return <AccessGate>{(access) => <Traceability access={access} />}</AccessGate>;
}

type State =
  | { kind: 'initial' }
  | { kind: 'loading'; id: string }
  | { kind: 'done'; id: string; data: TraceSearch }
  | { kind: 'error'; id: string; err: unknown };

const TYPE_LABEL: Record<TraceMatch['type'], string> = {
  raw_lot: 'Raw material lot',
  batch: 'Production batch',
  finished_lot: 'Finished goods lot',
};

function Traceability({ access }: { access: AccessContext }) {
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<State>({ kind: 'initial' });
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const ids = { input: useId(), help: useId(), err: useId() };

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
  const inputError = touched && trimmed === '' ? 'Enter a lot or batch ID to search.' : null;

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
        title="Unified Search"
        description="Look up one exact raw material lot, batch, or finished goods lot ID to see what was recorded upstream and downstream. Values are shown exactly as recorded; timestamps are local wall-clock text with no timezone recorded."
      />

      {noLines ? (
        <Notice title="No production line assigned" testId="status-no-lines">
          <p>Traceability results stay hidden until an administrator assigns you to at least one active line.</p>
        </Notice>
      ) : (
        <>
          <form onSubmit={submit} role="search" aria-label="Traceability search" noValidate className="rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-trace-search">
            <label htmlFor={ids.input} className="mb-1 block text-sm font-semibold">Exact lot or batch ID</label>
            <p id={ids.help} className="mb-2 text-sm text-muted-foreground">
              For example <span className="font-mono">RM-2026-0101</span> or <span className="font-mono">B-0091</span>. Press Enter or choose Search.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                id={ids.input}
                value={draft}
                maxLength={TRACE_ID_MAX}
                autoComplete="off"
                spellCheck={false}
                aria-describedby={inputError ? `${ids.help} ${ids.err}` : ids.help}
                aria-invalid={!!inputError}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="RM-2026-0101"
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
            {state.kind === 'initial' ? (
              <Notice title="Search one ID at a time" testId="status-trace-initial">
                <p>Results include only records on lines you can access. IDs must match exactly; partial matches are not returned.</p>
              </Notice>
            ) : state.kind === 'loading' ? (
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
        </>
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
      {data.scopeNotice ? (
        <Notice title="Results are limited to your access" testId="status-trace-scope">
          <p>{data.scopeNotice}</p>
          <p>Records on lines you are not assigned to are not shown. Ask an administrator if you need wider access.</p>
        </Notice>
      ) : null}
      {data.matches.length === 0 ? (
        <Notice title="No recorded match" testId="status-trace-no-match">
          <p>Nothing was recorded with exactly this ID on lines you can access. Check the ID on the label and try again.</p>
        </Notice>
      ) : (
        data.matches.map((m, i) => <MatchCard key={`${m.type}-${m.id}-${i}`} m={m} />)
      )}
    </section>
  );
}

function Warnings({ items, scope }: { items: TraceWarning[]; scope: string }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={`Warnings for ${scope}`} className="space-y-1.5" data-testid="list-trace-warnings">
      {items.map((w, i) => (
        <li key={`${w.code}-${i}`} className="flex gap-2 rounded-md border-l-4 border-l-destructive bg-destructive/5 px-3 py-2 text-sm">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <span>
            <span className="font-semibold">Warning:</span> {w.message} <span className="font-mono text-xs text-muted-foreground">({w.code})</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Unavailable() {
  return (
    <span className="rounded-sm border border-dashed border-muted-foreground px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
      Unavailable
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="break-words text-base [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function RawLot({ lot }: { lot: TraceRawLot }) {
  return (
    <div className="space-y-2 rounded-md border border-border p-3" data-testid={`trace-rawlot-${lot.id}`}>
      <p className="flex flex-wrap items-center gap-2 font-mono font-semibold">{lot.id} {!lot.available ? <Unavailable /> : null}</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <Field label="Ingredient"><Value v={lot.ingredient} /></Field>
        <Field label="Supplier"><Value v={lot.supplier} /></Field>
        <Field label="Received"><Recorded v={lot.receivedDate} /></Field>
        <Field label="Expiry"><Recorded v={lot.expiryDate} /></Field>
      </dl>
      <Warnings items={lot.warnings} scope={`raw lot ${lot.id}`} />
    </div>
  );
}

function FinishedLot({ lot }: { lot: TraceFinishedLot }) {
  return (
    <div className="space-y-2 rounded-md border border-border p-3" data-testid={`trace-finishedlot-${lot.id}`}>
      <p className="flex flex-wrap items-center gap-2 font-mono font-semibold">{lot.id} {!lot.available ? <Unavailable /> : null}</p>
      <dl className="grid gap-2 sm:grid-cols-3">
        <Field label="Product"><Value v={lot.product} /></Field>
        <Field label="Customer"><Value v={lot.customer} /></Field>
        <Field label="Shipped"><Recorded v={lot.shipDate} /></Field>
      </dl>
      <Warnings items={lot.warnings} scope={`finished lot ${lot.id}`} />
    </div>
  );
}

function Batch({ b }: { b: TraceBatch }) {
  const line = lineLabel(b.lineName, b.lineId);
  return (
    <article className="space-y-4 rounded-md border-2 border-border bg-background p-4" data-testid={`trace-batch-${b.id}`}>
      <header className="space-y-2">
        <h4 className="font-mono text-lg font-semibold">Batch {b.id}</h4>
        <dl className="grid gap-2 sm:grid-cols-3">
          <Field label="Product"><Value v={b.product} /></Field>
          <Field label="Line"><Value v={line} /></Field>
          <Field label="Produced"><Recorded v={b.producedAt} /></Field>
        </dl>
        <Warnings items={b.warnings} scope={`batch ${b.id}`} />
      </header>
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label={`Ingredient lots used in batch ${b.id}`} className="space-y-2">
          <h5 className="text-sm font-semibold">Ingredient lots in ({b.ingredients.length})</h5>
          {b.ingredients.length === 0 ? <p className="text-sm italic text-muted-foreground">No ingredient lots recorded.</p> : b.ingredients.map((l, i) => <RawLot key={`${l.id}-${i}`} lot={l} />)}
        </section>
        <section aria-label={`Finished lots from batch ${b.id}`} className="space-y-2">
          <h5 className="text-sm font-semibold">Finished lots out ({b.finishedLots.length})</h5>
          {b.finishedLots.length === 0 ? <p className="text-sm italic text-muted-foreground">No finished lots recorded.</p> : b.finishedLots.map((l, i) => <FinishedLot key={`${l.id}-${i}`} lot={l} />)}
        </section>
      </div>
    </article>
  );
}

function MatchCard({ m }: { m: TraceMatch }) {
  return (
    <article className="space-y-4 rounded-md border border-card-border border-l-4 border-l-primary bg-card p-5 sm:p-6" data-testid={`trace-match-${m.type}-${m.id}`}>
      <header className="space-y-1">
        <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">{TYPE_LABEL[m.type] ?? m.type}</p>
        <h3 className="break-all font-mono text-2xl font-semibold">{m.id}</h3>
      </header>
      <Warnings items={m.warnings} scope={`match ${m.id}`} />
      {m.rawLot ? <RawLot lot={m.rawLot} /> : null}
      {m.finishedLot ? <FinishedLot lot={m.finishedLot} /> : null}
      <section aria-label={`Batches linked to ${m.id}`} className="space-y-3">
        <h4 className="text-base font-semibold">Linked batches ({m.batches.length})</h4>
        {m.batches.length === 0 ? (
          <p className="text-sm italic text-muted-foreground">No linked batches recorded on lines you can access.</p>
        ) : (
          m.batches.map((b, i) => <Batch key={`${b.id}-${i}`} b={b} />)
        )}
      </section>
    </article>
  );
}
