import { useEffect, useId, useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Minus, ShieldOff, AlertTriangle } from 'lucide-react';
import {
  getGetAccessQueryKey,
  getGetProductionContextQueryKey,
  useGetProductionContext,
  type AccessContext,
  type ProductionContext,
} from '@workspace/api-client-react';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { AccessGate, RetryButton } from '@/app/access-gate';
import { ACCESS_REFRESH_MS, errorMessage, errorStatus, retryPolicy } from '@/app/session';

export function ProductionPage() {
  useDocumentTitle('Production & Batch Management');
  return <AccessGate>{(access) => <ProductionContent access={access} />}</AccessGate>;
}

const PERMISSIONS: { key: keyof Pick<ProductionContext, 'canRecord' | 'canApprove' | 'canCorrectApproved'>; label: string; yes: string; no: string }[] = [
  { key: 'canRecord', label: 'Record production', yes: 'You may record production entries for this line.', no: 'You cannot record production entries for this line.' },
  { key: 'canApprove', label: 'Approve records', yes: 'You may approve submitted records for this line.', no: 'You cannot approve records for this line.' },
  {
    key: 'canCorrectApproved',
    label: 'Correct approved records',
    yes: 'You may correct records after they have been approved on this line.',
    no: 'You cannot change records once they are approved.',
  },
];

function ProductionContent({ access }: { access: AccessContext }) {
  const lines = access.lines;
  const [chosen, setChosen] = useState<number | null>(null);
  const selectId = useId();

  // Derived: a selection only counts while the server still lists the line.
  const lineId = lines.length === 1 ? lines[0].id : lines.some((l) => l.id === chosen) ? chosen : null;

  useEffect(() => {
    if (chosen !== null && !lines.some((l) => l.id === chosen)) setChosen(null);
  }, [lines, chosen]);

  const header = (
    <PageHeader
      eyebrow="Zahra Foods / Production"
      title="Production & Batch Management"
      description={access.role === 'admin' ? "Administrator access: all production lines and all Production permissions." : "Your line assignment and what you are permitted to do on it."}
    />
  );

  if (lines.length === 0) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-8">
        {header}
        <section role="status" data-testid="status-no-lines" className="flex gap-4 rounded-md border border-card-border border-l-4 border-l-destructive bg-card p-5 sm:p-6">
          <ShieldOff aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
          <div className="space-y-2 text-base leading-relaxed text-muted-foreground">
            <h2 className="text-lg font-semibold text-card-foreground">No production line assigned</h2>
            <p>You cannot enter Production until an administrator assigns you to at least one line.</p>
            {access.canManageAccess ? (
              <p>
                You can still manage staff access from{' '}
                <Link href="/access" className="font-semibold text-primary underline underline-offset-4" data-testid="link-access-from-production">
                  Access management
                </Link>
                .
              </p>
            ) : null}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      {header}

      {lines.length > 1 ? (
        <div className="space-y-2 rounded-md border border-card-border bg-card p-5 sm:p-6">
          <label htmlFor={selectId} className="block text-base font-semibold text-card-foreground">
            Production line
          </label>
          <p id={`${selectId}-hint`} className="text-sm text-muted-foreground">
            You are assigned to {lines.length} lines. Choose the one you are working on.
          </p>
          <select
            id={selectId}
            aria-describedby={`${selectId}-hint`}
            data-testid="select-line"
            value={lineId ?? ''}
            onChange={(e) => setChosen(e.target.value ? Number(e.target.value) : null)}
            className="mt-1 block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base sm:max-w-sm"
          >
            <option value="">Select a line</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-base text-muted-foreground" data-testid="text-sole-line">
          Assigned line: <span className="font-semibold text-foreground">{lines[0].name}</span>
        </p>
      )}

      {lineId === null ? (
        <Notice title="Select a line to continue" testId="status-line-required">
          <p>{access.role === 'admin' ? 'Choose any production line to view your full permissions.' : 'Line details stay hidden until you choose one of your assigned lines.'}</p>
        </Notice>
      ) : (
        <LineContext key={lineId} lineId={lineId} />
      )}

      <section aria-labelledby="batches-link-title" className="rounded-md border border-card-border bg-card p-5 sm:p-6">
        <h2 id="batches-link-title" className="text-lg font-semibold text-card-foreground">Batch records</h2>
        <p className="mt-1 text-base text-muted-foreground">Search and view production batches for your lines, or register a new one.</p>
        <Link
          href="/production/batches"
          data-testid="link-batches"
          className="mt-4 inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          View batch records
          <ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" />
        </Link>
        {access.canRecord ? (
          <Link href="/production/batches/new" data-testid="link-register-batch" className="ml-3 mt-4 inline-flex min-h-11 items-center rounded-md border-2 border-primary px-4 font-semibold text-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring focus-visible:ring-offset-2">
            Register a batch
          </Link>
        ) : null}
      </section>

      <Notice title="Batch editing is available from batch details" testId="status-workflows-unavailable">
        <p>Open a batch record to make an authorized correction, explicitly submit a draft or returned record, or review a pending submission. Corrections require a reason and preserve the original entry time. Supervisors' own complete submissions are automatically approved; operator and administrator submissions remain pending review.</p>
      </Notice>
    </div>
  );
}

function LineContext({ lineId }: { lineId: number }) {
  const queryClient = useQueryClient();
  const q = useGetProductionContext(
    { lineId },
    {
      query: {
        queryKey: getGetProductionContextQueryKey({ lineId }),
        retry: retryPolicy,
        refetchInterval: ACCESS_REFRESH_MS,
        refetchOnWindowFocus: 'always',
      },
    },
  );

  const forbidden = q.isError && (errorStatus(q.error) === 403 || errorStatus(q.error) === 401);
  useEffect(() => {
    // Server refused: re-read permissions so the UI catches up with the revocation.
    if (forbidden) void queryClient.invalidateQueries({ queryKey: getGetAccessQueryKey() });
  }, [forbidden, queryClient]);

  if (q.isPending) {
    return (
      <div aria-busy="true" className="space-y-3" data-testid="status-context-loading">
        <p className="sr-only" role="status">Loading line permissions</p>
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  if (q.isError) {
    return (
      <section role="alert" data-testid={forbidden ? 'status-context-forbidden' : 'status-context-error'} className="flex gap-4 rounded-md border border-card-border border-l-4 border-l-destructive bg-card p-5 sm:p-6">
        <AlertTriangle aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
        <div className="space-y-3 text-base text-muted-foreground">
          <h2 className="text-lg font-semibold text-card-foreground">
            {forbidden ? 'Access to this line was refused' : 'Could not load line details'}
          </h2>
          <p>{forbidden ? 'Your permissions may have changed. They are being refreshed now.' : errorMessage(q.error)}</p>
          {!forbidden ? <RetryButton onClick={() => void q.refetch()} testId="button-retry-context" /> : null}
        </div>
      </section>
    );
  }

  const ctx = q.data;
  return (
    <section aria-labelledby="line-perm-title" className="rounded-md border border-card-border bg-card" data-testid="section-line-permissions">
      <div className="border-b border-border px-5 py-4 sm:px-6">
        <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">Line {ctx.line.id}</p>
        <h2 id="line-perm-title" className="text-xl font-semibold text-card-foreground" data-testid="text-line-name">
          {ctx.line.name}
        </h2>
      </div>
      <ul className="divide-y divide-border">
        {PERMISSIONS.map((p) => {
          const ok = ctx[p.key];
          return (
            <li key={p.key} className="flex gap-4 px-5 py-4 sm:px-6" data-testid={`perm-${p.key}`}>
              <span
                aria-hidden="true"
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${ok ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
              >
                {ok ? <Check className="h-5 w-5" /> : <Minus className="h-5 w-5" />}
              </span>
              <div>
                <p className="font-semibold text-card-foreground">
                  {p.label}: <span className={ok ? 'text-primary' : 'text-muted-foreground'}>{ok ? 'Allowed' : 'Not allowed'}</span>
                </p>
                <p className="text-sm text-muted-foreground">{ok ? p.yes : p.no}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
