import { useState, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { ChevronLeft } from 'lucide-react';
import { getGetProductionBatchQueryKey, useGetProductionBatch, type AccessContext, type ProductionBatch, type RawMaterialUsage } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { BatchEditForm } from './batch-edit-form';
import { BatchReviewControls } from './batch-review-controls';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { AccessGate } from '@/app/access-gate';
import { ACCESS_REFRESH_MS, errorStatus, retryPolicy } from '@/app/session';
import { Instant, RegistrationBadge } from './registration';
import { EntryTimingExplanation } from './entry-timing';
import { BatchAllocationPanel } from '@/features/orders/batch-allocation-panel';
import { ErrorPanel, Missing, Quantity, Recorded, Value, focusRing, lineLabel, useRefreshAccessOnDenied } from './batch-shared';

const PREFIX = '/production/batches/';

/** Decode the route segment exactly once; raw ID is re-encoded exactly once for the API. */
function useBatchId(): string | null {
  const [location] = useLocation();
  const segment = location.startsWith(PREFIX) ? location.slice(PREFIX.length) : '';
  const raw = segment.endsWith('/view') ? segment.slice(0, -5) : segment;
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function BatchDetailPage() {
  const batchId = useBatchId();
  useDocumentTitle(batchId ? `Batch ${batchId}` : 'Batch record');
  return <AccessGate>{(access) => <BatchDetail key={batchId} batchId={batchId} access={access} />}</AccessGate>;
}

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="grid gap-1 px-5 py-4 sm:grid-cols-[14rem_1fr] sm:gap-6 sm:px-6">
      <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-base text-card-foreground">
        {children}
        {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      </dd>
    </div>
  );
}

function UsageTable({ usage }: { usage?: RawMaterialUsage[] }) {
  const seen = new Set<string>();
  const rows = (usage ?? []).filter((u) => (seen.has(u.lotId) ? false : (seen.add(u.lotId), true)));
  if (!rows.length) return <span className="text-muted-foreground" data-testid="text-usage-not-recorded">Not recorded</span>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="table-raw-material-usage">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th scope="col" className="py-2 pr-4 font-semibold">Lot ID</th>
            <th scope="col" className="py-2 pr-4 font-semibold">Ingredient</th>
            <th scope="col" className="py-2 text-right font-semibold">Consumed</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((u) => (
            <tr key={u.lotId} data-testid={`row-usage-${u.lotId}`}>
              <td className="py-2 pr-4 font-mono font-semibold">{u.lotId}</td>
              <td className="py-2 pr-4">{u.ingredientName ?? <Missing />}</td>
              <td className="py-2 text-right font-mono tabular-nums">{u.consumedKg ? `${u.consumedKg} kg` : <span className="font-sans text-muted-foreground">Quantity unknown</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BatchDetail({ batchId, access }: { batchId: string | null; access: AccessContext }) {
  const [editing, setEditing] = useState<ProductionBatch | null>(null);
  const search = useSearch();
  const backHref = `/production/batches${search ? `?${search}` : ''}`;
  const encoded = batchId ? encodeURIComponent(batchId) : '';

  const q = useGetProductionBatch(encoded, {
    query: {
      queryKey: getGetProductionBatchQueryKey(encoded),
      enabled: !!batchId,
      retry: retryPolicy,
      refetchInterval: ACCESS_REFRESH_MS,
      refetchOnWindowFocus: 'always',
      staleTime: 0,
    },
  });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  const notFound = q.isError && errorStatus(q.error) === 404;

  const back = (
    <Link href={backHref} className={`inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid="link-back-batches">
      <ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" /> Back to batch records
    </Link>
  );

  let body: ReactNode;
  if (!batchId) {
    body = (
      <Notice title="Batch not found" testId="status-batch-missing">
        <p>This link does not contain a valid batch identifier.</p>
      </Notice>
    );
  } else if (q.isError) {
    body = notFound ? (
      <Notice title="Batch not found" testId="status-batch-missing">
        <p>
          No batch <span className="font-mono">{batchId}</span> is available to you. It may not exist, or it may belong to a line you are not assigned to.
        </p>
      </Notice>
    ) : (
      <ErrorPanel
        testId={denied ? 'status-batch-forbidden' : 'status-batch-error'}
        title={denied ? 'Access to this batch was refused' : 'Could not load this batch'}
        err={denied ? undefined : q.error}
        onRetry={denied ? undefined : () => void q.refetch()}
      >
        <p>{denied ? 'Your permissions may have changed. They are being refreshed now.' : 'The record is hidden until it can be loaded again.'}</p>
      </ErrorPanel>
    );
  } else if (!q.data) {
    body = (
      <div aria-busy="true" className="space-y-3" data-testid="status-batch-loading">
        <p className="sr-only" role="status">Loading batch record</p>
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
      </div>
    );
  } else {
    const b = q.data;
    body = editing ? <BatchEditForm batch={editing} access={access} onClose={() => { setEditing(null); void q.refetch(); }} /> : (
      <section aria-labelledby="batch-fields-title" className="rounded-md border border-card-border bg-card" data-testid="section-batch-detail">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-4 sm:px-6">
          <h2 id="batch-fields-title" className="text-xl font-semibold">Recorded fields</h2>
          {(access.canCorrectApproved || (access.canRecord && ['draft','returned','complete_unapproved'].includes(b.registrationState))) && b.editVersion &&
            <Button onClick={() => setEditing(b)} data-testid="button-edit-batch">Edit</Button>}
        </div>
        <BatchReviewControls batch={b} access={access} />
        <BatchAllocationPanel kind="batch" id={b.batchId} />
        <dl className="divide-y divide-border">
          <Row label="Created by"><Value v={b.creatorName ?? null} /></Row>
          <Row label="Submitted at"><Instant iso={b.submittedInstant ?? null} tz={b.timezone} /></Row>
          <Row label="Approval"><Value v={b.approverName ? `${b.approverName} — ${b.approvalMethod} approval` : null} /></Row>
          <Row label="Approved at"><Instant iso={b.approvedInstant ?? null} tz={b.timezone} /></Row>
          {b.returnReason && <Row label={b.registrationState === 'returned' ? 'Correction required' : 'Previous return reason'}>
            <p>{b.returnReason}</p><p>{b.returnerName}</p><Instant iso={b.returnedInstant ?? null} tz={b.timezone} />
          </Row>}
          <Row label="Registration state" hint={b.registrationState === 'legacy_unknown' ? 'Imported history. Whether it was complete or approved is not known.' : 'Corrections and review decisions are recorded in the audit history.'}>
            <RegistrationBadge state={b.registrationState} />
          </Row>
          {b.missingFields.length ? (
            <Row label="Missing fields"><span data-testid="text-missing-fields">{b.missingFields.join(', ')}</span></Row>
          ) : null}
          <Row label="Batch number"><span className="font-mono font-semibold" data-testid="text-batch-id">{b.batchId}</span></Row>
          <Row label="Product"><Value v={b.product} /></Row>
          <Row label="Production line">
            {lineLabel(b.lineName, b.lineId) ?? <Missing />}
            {b.lineId !== null && b.lineName ? <span className="ml-2 font-mono text-sm text-muted-foreground">(line {b.lineId})</span> : null}
          </Row>
          <Row label="Shift" hint="Shown as entered. Not derived from timestamps."><Value v={b.shift} /></Row>
          <Row label="Quantity"><Quantity v={b.quantityKg} /></Row>
          {b.registrationState === 'legacy_unknown' ? (
            <>
              <Row label="Produced at" hint="Wall-clock time as recorded. Timezone not recorded."><Recorded v={b.producedAt} /></Row>
              <Row label="Entered at" hint="Wall-clock time as recorded. Timezone not recorded."><Recorded v={b.enteredAt} /></Row>
            </>
          ) : (
            <>
              <Row label="Produced at" hint="When production happened, as entered by staff."><Instant iso={b.producedInstant} tz={b.timezone} /></Row>
              <Row label="Entered at" hint="Recorded automatically by the server when saved."><Instant iso={b.enteredInstant} tz={b.timezone} /></Row>
            </>
          )}
          <Row label="Entry timing (informational)"><EntryTimingExplanation timing={b.entryTiming} /></Row>
          <Row label="Expiry date" hint="As recorded."><Recorded v={b.expiryDate} /></Row>
          <Row label="Raw material lots used" hint="Historical usage may be incomplete or unknown. Lots not listed are not recorded as zero use. Usage records do not confirm inventory levels or availability.">
            <UsageTable usage={b.rawMaterialUsage} />
          </Row>
          <Row label="Notes">
            {b.notes && b.notes.trim() ? <p className="whitespace-pre-wrap">{b.notes}</p> : <Missing />}
          </Row>
        </dl>
      </section>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      {back}
      <PageHeader
        eyebrow="Zahra Foods / Production / Batch records"
        title={batchId ? `Batch ${batchId}` : 'Batch record'}
        description="Recorded batch details. Authorized corrections preserve the original entry time and require a reason."
      />
      {body}
    </div>
  );
}
