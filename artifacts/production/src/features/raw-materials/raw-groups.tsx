import { useState } from 'react';
import { Link } from 'wouter';
import { ArrowUpRight, FileText, PackagePlus } from 'lucide-react';
import {
  getGetRawSupplierQueryKey,
  useGetRawSupplier,
  type RawCatalogGroup,
  type RawCatalogGroupEntriesItem,
  type RawCatalogGroupPage,
  type RawCatalogEntry,
} from '@workspace/api-client-react';
import { retryPolicy } from '@/app/session';
import { ErrorPanel, focusRing } from '@/features/batches/batch-shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { EmptyState, KindBadge, ListSkeleton, Pager, ReceiptForm, Unknown, Val, detailHref } from './raw-shared';

type Kind = 'material' | 'supplier';
type Entry = RawCatalogGroupEntriesItem;

const plural = (n: number) => `${n} ${n === 1 ? 'receipt' : 'receipts'}`;

/** Exact group name; unknown/blank names are explicitly labelled, case and spacing preserved. */
function GroupName({ name }: { name: string | null }) {
  if (name === null) return <Unknown label="Name not recorded" />;
  if (name === '') return <Unknown label="(empty recorded name)" />;
  if (name.trim() === '') return <Unknown label={`(whitespace-only name: ${JSON.stringify(name)})`} />;
  return <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{name}</span>;
}

function Counts({ e, filtered }: { e: Entry; filtered: boolean }) {
  return (
    <span className="shrink-0 font-mono text-xs text-muted-foreground" data-testid={`text-receipts-${e.key}`}>
      {filtered ? (
        <>
          <span className="font-semibold text-foreground" data-testid={`text-matching-${e.key}`}>{e.matchingReceiptCount} matching</span> / {plural(e.receiptCount)} total
        </>
      ) : (
        plural(e.receiptCount)
      )}
    </span>
  );
}

function EntryRow({ e, kind, filtered, admin, onOpen, onRecord }: { e: Entry; kind: Kind; filtered: boolean; admin: boolean; onOpen: (e: Entry) => void; onRecord: (e: Entry) => void }) {
  const registered = e.kind === 'registered';
  const label = (
    <span className="flex min-w-0 flex-col gap-0.5">
      {registered ? (
        <span className="break-all font-mono text-xs" data-testid={`text-entry-id-${e.key}`}>ID {e.id ?? <Unknown label="missing" />}</span>
      ) : (
        <span className="text-xs text-muted-foreground">Exact string found on receipts</span>
      )}
      {e.notes !== null ? <span className="text-sm text-muted-foreground"><Val v={e.notes} /></span> : null}
    </span>
  );
  return (
    <li
      className={cn('flex flex-col gap-2 rounded-md border bg-background/60 px-3 py-2 sm:flex-row sm:items-center sm:justify-between', registered ? 'border-l-4 border-l-primary' : 'border-dashed border-l-4 border-l-sidebar-primary')}
      data-testid={`row-raw-${e.key}`}
    >
      {kind === 'material' ? (
        <Link href={detailHref(e.key)} className={cn('group flex min-w-0 flex-1 items-start gap-2 rounded hover:underline', focusRing)} data-testid={`link-raw-${e.key}`}>
          {label}
          <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        </Link>
      ) : (
        <button type="button" onClick={() => onOpen(e)} className={cn('flex min-w-0 flex-1 items-start gap-2 rounded text-left hover:underline', focusRing)} data-testid={`button-supplier-detail-${e.key}`}>
          {label}
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        </button>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Counts e={e} filtered={filtered} />
        {admin && registered && e.id ? (
          kind === 'material' ? (
            <Button asChild size="sm" variant="outline" className="min-h-9">
              <Link href={detailHref(e.key)} data-testid={`link-record-receipt-${e.key}`}><PackagePlus className="mr-1 h-4 w-4" aria-hidden="true" />Record receipt</Link>
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={() => onRecord(e)} data-testid={`button-record-receipt-${e.key}`}>
              <PackagePlus className="mr-1 h-4 w-4" aria-hidden="true" />Record receipt
            </Button>
          )
        ) : null}
      </div>
    </li>
  );
}

function Section({ title, entries, ...rest }: { title: string; entries: Entry[]; kind: Kind; filtered: boolean; admin: boolean; onOpen: (e: Entry) => void; onRecord: (e: Entry) => void; testId: string }) {
  if (entries.length === 0) return null;
  return (
    <div className="space-y-1.5" data-testid={rest.testId}>
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
        {title} <span className="text-foreground">({entries.length})</span>
      </p>
      <ul className="space-y-1.5">
        {entries.map((e) => <EntryRow key={e.key} e={e} kind={rest.kind} filtered={rest.filtered} admin={rest.admin} onOpen={rest.onOpen} onRecord={rest.onRecord} />)}
      </ul>
    </div>
  );
}

function GroupCard({ g, kind, filtered, admin, onOpen, onRecord }: { g: RawCatalogGroup; kind: Kind; filtered: boolean; admin: boolean; onOpen: (e: Entry) => void; onRecord: (e: Entry) => void }) {
  const hist = g.entries.filter((e) => e.kind !== 'registered');
  const reg = g.entries.filter((e) => e.kind === 'registered');
  const p = { kind, filtered, admin, onOpen, onRecord };
  return (
    <li className="space-y-3 rounded-md border border-card-border bg-card p-4" data-testid={`card-group-${g.key}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="min-w-0 text-lg font-semibold" data-testid={`text-group-name-${g.key}`}><GroupName name={g.name} /></h3>
        <span className="font-mono text-xs text-muted-foreground">
          {reg.length} registered / {hist.length} historical
        </span>
      </div>
      {reg.length > 1 ? <p className="text-xs text-muted-foreground">Several registered entries share this exact name. Each keeps its own ID and receipts.</p> : null}
      <Section title="Historical receipts" entries={hist} testId={`section-historical-${g.key}`} {...p} />
      <Section title="Registered catalog entries" entries={reg} testId={`section-registered-${g.key}`} {...p} />
    </li>
  );
}

function SupplierDetail({ entry }: { entry: RawCatalogEntry }) {
  const [page, setPage] = useState(1);
  const params = { key: entry.key, page };
  const r = useGetRawSupplier(params, { query: { queryKey: getGetRawSupplierQueryKey(params), retry: retryPolicy } });
  if (r.isLoading) return <ListSkeleton rows={3} />;
  if (r.isError) return <ErrorPanel title="Could not load this supplier" err={r.error} onRetry={() => void r.refetch()} testId="error-supplier-detail" />;
  const d = r.data;
  if (!d) return null;
  const s = d.supplier;
  return (
    <div className="space-y-4">
      <dl className="grid gap-3 rounded-md border border-border bg-muted/40 p-3 text-sm sm:grid-cols-2" data-testid="card-supplier-detail">
        <div><dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Kind</dt><dd className="mt-1"><KindBadge kind={s.kind} /></dd></div>
        <div><dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Receipts (this identity)</dt><dd className="mt-1 font-semibold">{s.receiptCount}</dd></div>
        <div className="sm:col-span-2"><dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Exact name</dt><dd className="mt-1"><GroupName name={s.name} /></dd></div>
        <div className="sm:col-span-2"><dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Registered ID</dt><dd className="mt-1 break-all font-mono">{s.id ?? <Unknown label="None (recorded name only)" />}</dd></div>
        <div className="sm:col-span-2"><dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Notes</dt><dd className="mt-1"><Val v={s.notes} label="No notes" /></dd></div>
      </dl>
      <div className="space-y-2">
        <h3 className="font-semibold">Receipts</h3>
        {d.receipts.length === 0 ? (
          <EmptyState title="No receipts recorded for this identity" testId="empty-supplier-receipts" />
        ) : (
          <ul className="max-h-80 space-y-1.5 overflow-y-auto">
            {d.receipts.map((rc) => (
              <li key={rc.lotId} className="grid gap-1 rounded-md border border-border px-3 py-2 text-sm sm:grid-cols-[1fr_1fr_auto_auto] sm:gap-3" data-testid={`row-supplier-receipt-${rc.lotId}`}>
                <span className="font-mono font-semibold [overflow-wrap:anywhere]">{rc.lotId}</span>
                <span>Recorded ingredient: <Val v={rc.ingredientName} /></span>
                <span>Received: <Val v={rc.receivedDate} mono label="date not recorded" /></span>
                <span>Expiry: <Val v={rc.expiryDate} mono label="date not recorded" /></span>
              </li>
            ))}
          </ul>
        )}
        <Pager page={d.page} hasMore={d.hasMore} onPage={setPage} testId="pager-supplier-receipts" />
      </div>
    </div>
  );
}

/** One card per exact name. Entries inside stay separate identities with their own counts and actions. */
export function GroupList({ kind, page, admin }: { kind: Kind; page: RawCatalogGroupPage; admin: boolean }) {
  const [open, setOpen] = useState<Entry | null>(null);
  const [record, setRecord] = useState<Entry | null>(null);
  return (
    <>
      {page.filtered ? <p className="text-sm text-muted-foreground" data-testid="text-groups-filtered">Filters are active: counts show matching receipts / all receipts for each identity.</p> : null}
      <ul className="space-y-3" data-testid={`list-groups-${kind}`}>
        {page.groups.map((g) => <GroupCard key={g.key} g={g} kind={kind} filtered={page.filtered} admin={admin} onOpen={setOpen} onRecord={setRecord} />)}
      </ul>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" data-testid="dialog-supplier-detail">
          <DialogHeader>
            <DialogTitle>Supplier identity</DialogTitle>
            <DialogDescription>Read-only. Shows only receipts belonging to this exact identity.</DialogDescription>
          </DialogHeader>
          {open ? <SupplierDetail key={open.key} entry={open} /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!record} onOpenChange={(o) => !o && setRecord(null)}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" data-testid="dialog-supplier-receipt">
          <DialogHeader>
            <DialogTitle>Record receipt</DialogTitle>
            <DialogDescription>Supplier is preselected. Choose the registered material yourself.</DialogDescription>
          </DialogHeader>
          {record ? <ReceiptForm key={record.key} initialSupplier={record} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
