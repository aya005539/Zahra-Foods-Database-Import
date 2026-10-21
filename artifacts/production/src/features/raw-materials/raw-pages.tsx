import { useEffect, useState, type ReactNode } from 'react';
import { useSession } from '@/app/session';
import { Link, useSearch } from 'wouter';
import { ArrowLeft, ChevronDown, ChevronRight } from 'lucide-react';
import {
  getGetRawMaterialQueryKey,
  getGetRawReceiptEvidenceQueryKey,
  getListRawMaterialsQueryKey,
  getListRawSuppliersQueryKey,
  useGetRawMaterial,
  useGetRawReceiptEvidence,
  useListRawMaterials,
  useListRawSuppliers,
  type AccessContext,
  type ListRawMaterialsParams,
  type RawCatalogEntry,
  type RawReceipt,
} from '@workspace/api-client-react';
import { AccessGate } from '@/app/access-gate';
import { retryPolicy } from '@/app/session';
import { ErrorPanel, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import {
  EmptyState, EntryName, KindBadge, ListSkeleton, Pager, ReceiptForm, RegisterForm, SectionNav, SuggestBox, Unknown, Val,
  accessKey, canManageRaw, canReadRaw, detailHref, useDebounced,
} from './raw-shared';
import { ImportNamesPanel } from './raw-import';

const EYEBROW = 'Zahra Foods / Raw materials';

function Gate({ title, children }: { title: string; children: (a: AccessContext) => ReactNode }) {
  useDocumentTitle(title);
  return (
    <AccessGate>
      {(a) =>
        canReadRaw(a) ? (
          <div key={accessKey(a)}>{children(a)}</div>
        ) : (
          <div className="mx-auto w-full max-w-5xl space-y-8">
            <PageHeader eyebrow={EYEBROW} title={title} />
            <Notice title="No raw materials access" testId="status-raw-no-access">
              Raw materials are visible to active admins and to users assigned to at least one production line. Ask an admin to review your access.
            </Notice>
          </div>
        )
      }
    </AccessGate>
  );
}

function CatalogRow({ e, link }: { e: RawCatalogEntry; link: boolean }) {
  const body = (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <EntryName e={e} />
          <KindBadge kind={e.kind} />
        </div>
        {e.notes !== null ? <p className="text-sm text-muted-foreground"><Val v={e.notes} /></p> : null}
      </div>
      <span className="shrink-0 font-mono text-sm text-muted-foreground" data-testid={`text-receipts-${e.key}`}>
        {e.receiptCount} {e.receiptCount === 1 ? 'receipt' : 'receipts'}
      </span>
    </div>
  );
  const cls = cn(
    'block rounded-md border bg-card px-4 py-3',
    e.kind === 'registered' ? 'border-card-border border-l-4 border-l-primary' : 'border-dashed border-foreground/30 border-l-4 border-l-sidebar-primary',
  );
  return (
    <li data-testid={`row-raw-${e.key}`}>
      {link ? (
        <Link href={detailHref(e.key)} className={cn(cls, 'hover:bg-muted', focusRing)} data-testid={`link-raw-${e.key}`}>{body}</Link>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  );
}

const Legend = () => (
  <p className="text-sm text-muted-foreground">
    <strong className="text-foreground">Registered</strong> entries are catalog records. <strong className="text-foreground">Recorded names</strong> are exact strings found on receipts. Identical names are not assumed to be the same thing.
  </p>
);

export function RawMaterialsPage() {
  return <Gate title="Raw materials">{(a) => <Materials admin={canManageRaw(a)} />}</Gate>;
}

function Materials({ admin }: { admin: boolean }) {
  const [q, setQ] = useState('');
  const [supplier, setSupplier] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const ds = useDebounced(supplier);
  useEffect(() => setPage(1), [dq, ds, from, to, unknown]);
  const params: ListRawMaterialsParams = {
    page,
    query: dq || undefined,
    supplier: ds || undefined,
    ...(unknown ? { unknownExpiry: 'true' as const } : { expiryFrom: from || undefined, expiryTo: to || undefined }),
  };
  const r = useListRawMaterials(params, { query: { queryKey: getListRawMaterialsQueryKey(params), retry: retryPolicy } });
  const denied = useRefreshAccessOnDenied(r.error, r.isError);
  const lotFilters = !!(ds || unknown || from || to);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <PageHeader eyebrow={EYEBROW} title="Raw materials" description="Registered materials and ingredient names recorded on received lots." />
      <SectionNav current="materials" />
      <div className={cn('grid gap-8', admin && 'lg:grid-cols-[minmax(0,1fr)_22rem]')}>
        <section className="min-w-0 space-y-4" aria-label="Materials">
          <div className="grid gap-3 rounded-md border border-border bg-muted/40 p-4 sm:grid-cols-2">
            <SuggestBox kind="material" value={q} onChange={setQ} label="Material name contains" testId="input-material-search" />
            <SuggestBox kind="supplier" value={supplier} onChange={setSupplier} label="Recorded supplier contains" testId="input-material-supplier" />
            <div className="space-y-1.5">
              <Label htmlFor="input-expiry-from">Expiry from (inclusive)</Label>
              <Input id="input-expiry-from" type="date" value={from} disabled={unknown} onChange={(e) => setFrom(e.target.value)} className="min-h-11" data-testid="input-expiry-from" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="input-expiry-to">Expiry to (inclusive)</Label>
              <Input id="input-expiry-to" type="date" value={to} disabled={unknown} onChange={(e) => setTo(e.target.value)} className="min-h-11" data-testid="input-expiry-to" />
            </div>
            <label className="flex min-h-11 items-center gap-2 sm:col-span-2">
              <Checkbox checked={unknown} onCheckedChange={(v) => setUnknown(v === true)} data-testid="checkbox-unknown-expiry" />
              <span>Only lots with unknown expiry (replaces the date range)</span>
            </label>
          </div>
          <Legend />
          {r.isLoading ? (
            <ListSkeleton />
          ) : r.isError ? (
            <ErrorPanel title={denied ? 'Access changed' : 'Could not load materials'} err={r.error} onRetry={() => void r.refetch()} testId="error-materials" />
          ) : r.data && r.data.items.length === 0 ? (
            <EmptyState title="No materials match" testId="empty-materials">
              {lotFilters ? 'Lot filters only show materials with matching receipts. Clear them to see materials without lots.' : admin ? 'Register the first material using the form.' : 'Nothing has been registered or recorded yet.'}
            </EmptyState>
          ) : r.data ? (
            <>
              <ul className="space-y-2">{r.data.items.map((e) => <CatalogRow key={e.key} e={e} link />)}</ul>
              <Pager page={r.data.page} hasMore={r.data.hasMore} onPage={setPage} testId="pager-materials" />
            </>
          ) : null}
        </section>
        {admin ? (
          <aside className="min-w-0 space-y-6">
            <RegisterForm kind="material" />
            <ReceiptForm />
            <ImportNamesPanel />
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export function RawSuppliersPage() {
  return <Gate title="Suppliers">{(a) => <Suppliers admin={canManageRaw(a)} />}</Gate>;
}

function Suppliers({ admin }: { admin: boolean }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  useEffect(() => setPage(1), [dq]);
  const params = { page, query: dq || undefined };
  const r = useListRawSuppliers(params, { query: { queryKey: getListRawSuppliersQueryKey(params), retry: retryPolicy } });
  const denied = useRefreshAccessOnDenied(r.error, r.isError);
  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <PageHeader eyebrow={EYEBROW} title="Suppliers" description="Registered suppliers and supplier names recorded on received lots." />
      <SectionNav current="suppliers" />
      <div className={cn('grid gap-8', admin && 'lg:grid-cols-[minmax(0,1fr)_22rem]')}>
        <section className="min-w-0 space-y-4" aria-label="Suppliers">
          <SuggestBox kind="supplier" value={q} onChange={setQ} label="Supplier name contains" testId="input-supplier-search" />
          <Legend />
          {r.isLoading ? (
            <ListSkeleton />
          ) : r.isError ? (
            <ErrorPanel title={denied ? 'Access changed' : 'Could not load suppliers'} err={r.error} onRetry={() => void r.refetch()} testId="error-suppliers" />
          ) : r.data && r.data.items.length === 0 ? (
            <EmptyState title="No suppliers match" testId="empty-suppliers">{dq ? 'Try a shorter search.' : 'No suppliers registered or recorded yet.'}</EmptyState>
          ) : r.data ? (
            <>
              <ul className="space-y-2">{r.data.items.map((e) => <CatalogRow key={e.key} e={e} link={false} />)}</ul>
              <Pager page={r.data.page} hasMore={r.data.hasMore} onPage={setPage} testId="pager-suppliers" />
            </>
          ) : null}
        </section>
        {admin ? (
          <aside className="space-y-6">
            <RegisterForm kind="supplier" />
            <ImportNamesPanel />
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export function RawMaterialDetailPage() {
  return <Gate title="Raw material">{(a) => <Detail admin={canManageRaw(a)} />}</Gate>;
}

function Detail({ admin }: { admin: boolean }) {
  const search = useSearch();
  const key = new URLSearchParams(search).get('key') ?? '';
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [key]);
  const params = { key, page };
  const r = useGetRawMaterial(params, { query: { queryKey: getGetRawMaterialQueryKey(params), enabled: !!key, retry: retryPolicy } });
  const denied = useRefreshAccessOnDenied(r.error, r.isError);
  const back = (
    <Link href="/raw-materials" className={cn('inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline', focusRing)} data-testid="link-back-materials">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All materials
    </Link>
  );
  if (!key)
    return (
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <PageHeader eyebrow={EYEBROW} title="Raw material" />
        {back}
        <EmptyState title="No material selected" testId="empty-detail-key">Open a material from the list.</EmptyState>
      </div>
    );
  const d = r.data;
  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <PageHeader eyebrow={EYEBROW} title={d ? (d.material.name ?? 'Name not recorded') : 'Raw material'} />
      {back}
      {r.isLoading ? (
        <ListSkeleton rows={4} />
      ) : r.isError ? (
        <ErrorPanel title={denied ? 'Access changed' : 'Could not load this material'} err={r.error} onRetry={() => void r.refetch()} testId="error-detail" />
      ) : d ? (
        <>
          <section className="grid gap-4 rounded-md border border-card-border bg-card p-5 sm:grid-cols-3" data-testid="card-material">
            <div><p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">Kind</p><div className="mt-1"><KindBadge kind={d.material.kind} /></div></div>
            <div><p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">Receipts</p><p className="mt-1 text-2xl font-semibold">{d.material.receiptCount}</p></div>
            <div><p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">Registered ID</p><p className="mt-1 break-all font-mono text-sm">{d.material.id ?? <Unknown label="None (recorded name only)" />}</p></div>
            <div className="sm:col-span-3"><p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">Notes</p><p className="mt-1"><Val v={d.material.notes} label="No notes" /></p></div>
          </section>

          <section className="space-y-3" aria-labelledby="sup-title">
            <h2 id="sup-title" className="text-xl font-semibold">Explicitly associated suppliers</h2>
            <p className="text-sm text-muted-foreground">These associations come only from explicit register selections on new receipts. Recorded supplier names on historical receipts are shown below, not matched to registers.</p>
            {d.suppliers.length === 0 ? (
              <EmptyState title="No registered supplier associations recorded" testId="empty-detail-suppliers" />
            ) : (
              <ul className="flex flex-wrap gap-2">
                {d.suppliers.map((s) => (
                  <li key={s.key} className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2" data-testid={`row-detail-supplier-${s.key}`}>
                    <EntryName e={s} /> <KindBadge kind={s.kind} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3" aria-labelledby="rec-title">
            <h2 id="rec-title" className="text-xl font-semibold">Receipts</h2>
            {d.receipts.length === 0 ? (
              <EmptyState title="No receipts recorded" testId="empty-detail-receipts">{admin && d.material.kind === 'registered' ? 'Record a receipt below.' : null}</EmptyState>
            ) : (
              <ul className="space-y-2">{d.receipts.map((rc) => <ReceiptRow key={rc.lotId} r={rc} />)}</ul>
            )}
            <Pager page={d.page} hasMore={d.hasMore} onPage={setPage} testId="pager-receipts" />
          </section>

          {admin && d.material.kind === 'registered' ? <ReceiptForm key={d.material.key} initialMaterial={d.material} /> : null}
        </>
      ) : null}
    </div>
  );
}

function ReceiptRow({ r }: { r: RawReceipt }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-md border border-card-border bg-card" data-testid={`row-receipt-${r.lotId}`}>
      <div className="grid gap-2 p-4 sm:grid-cols-[1.2fr_1fr_1fr_1fr_1fr_auto] sm:items-center">
        <Cell label="Lot"><span className="font-mono">{r.lotId}</span></Cell>
        <Cell label="Ingredient"><Val v={r.ingredientName} /></Cell>
        <Cell label="Supplier"><Val v={r.supplier} /></Cell>
        <Cell label="Received"><Val v={r.receivedDate} mono /></Cell>
        <Cell label="Expiry"><Val v={r.expiryDate} mono /></Cell>
        <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid={`button-evidence-${r.lotId}`}>
          {open ? <ChevronDown className="mr-1 h-4 w-4" aria-hidden="true" /> : <ChevronRight className="mr-1 h-4 w-4" aria-hidden="true" />} Downstream
        </Button>
      </div>
      {open ? <Evidence lotId={r.lotId} /> : null}
    </li>
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <div className="break-words">{children}</div>
    </div>
  );
}

function Evidence({ lotId }: { lotId: string }) {
  const { access } = useSession();
  const params = { lotId };
  const r = useGetRawReceiptEvidence(params, { query: {
    queryKey: [...getGetRawReceiptEvidenceQueryKey(params), access ? accessKey(access) : 'no-access'],
    enabled: !!access && canReadRaw(access), retry: retryPolicy,
  } });
  return (
    <div className="space-y-4 border-t border-border bg-muted/40 p-4" data-testid={`panel-evidence-${lotId}`}>
      {r.isLoading ? (
        <ListSkeleton rows={2} />
      ) : r.isError ? (
        <ErrorPanel title="Could not load downstream evidence" err={r.error} onRetry={() => void r.refetch()} testId={`error-evidence-${lotId}`} />
      ) : r.data ? (
        <>
          <p className="rounded-md border-l-4 border-l-sidebar-primary bg-card px-3 py-2 text-sm" data-testid={`text-evidence-notice-${lotId}`}>{r.data.notice}</p>
          <div>
            <h3 className="font-semibold">Batches using this lot</h3>
            {r.data.batches.length === 0 ? (
              <p className="text-sm text-muted-foreground">No batch usage recorded.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {r.data.batches.map((b) => (
                  <li key={b.batchId} className="flex flex-wrap gap-x-4" data-testid={`row-evidence-batch-${b.batchId}`}>
                    <span className="font-mono">{b.batchId}</span>
                    <span>Line: {b.lineId === null ? <Unknown /> : b.lineId}</span>
                    <span>Product: <Val v={b.product} /></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="font-semibold">Finished lots recorded from those batches</h3>
            {r.data.finishedLots.length === 0 ? (
              <p className="text-sm text-muted-foreground">No finished lots recorded.</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {r.data.finishedLots.map((f) => (
                  <li key={f.lotId} className="rounded-md bg-card px-3 py-2" data-testid={`row-evidence-finished-${f.lotId}`}>
                    <span className="font-mono font-semibold">{f.lotId}</span>
                    <div className="mt-1 flex flex-wrap gap-x-4">
                      <span>Product: <Val v={f.product} /></span>
                      <span>Recorded customer: <Val v={f.customer} /></span>
                      <span>Recorded ship date: <Val v={f.shipDate} mono /></span>
                      <span>Batches: <span className="font-mono">{f.batchIds.join(', ') || 'none recorded'}</span></span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
