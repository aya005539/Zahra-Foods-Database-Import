import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight, List, Pencil, Search, X } from 'lucide-react';
import {
  getGetFinishedLotQueryKey,
  getListFinishedLotBatchChoicesQueryKey,
  getListFinishedLotsQueryKey,
  useCreateFinishedLot,
  useGetFinishedLot,
  useListFinishedLotBatchChoices,
  useListFinishedLots,
  useUpdateFinishedLot,
  type AccessContext,
  type ManagedFinishedLot,
} from '@workspace/api-client-react';
import { AccessGate } from '@/app/access-gate';
import { ACCESS_REFRESH_MS, errorMessage, errorStatus, retryPolicy } from '@/app/session';
import { ErrorPanel, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { notifyFinishedLotsChanged } from '@/features/finished-lots/changes';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const DASH = '-';
const show = (v: string | null) => (v === null ? DASH : v);

export function canCreateFinishedLots(a: AccessContext) {
  if (!a.active || a.role === null) return false;
  return a.role === 'admin' || a.canRecord || (a.role === 'sales' && a.lines.length > 0);
}

export function FinishedLotsPage() {
  useDocumentTitle('Finished Lots');
  return (
    <AccessGate>
      {(access) => (
        // Remount on any access change so drafts and protected state are cleared.
        <ScopedFinishedLots key={JSON.stringify([access.subject,access.version,access.role,access.lines])} canCreate={canCreateFinishedLots(access)} />
      )}
    </AccessGate>
  );
}

type Mode = { kind: 'create' } | { kind: 'edit'; id: string };

function ScopedFinishedLots({canCreate}: {canCreate:boolean}) {
  const [client] = useState(() => new QueryClient());
  useEffect(() => () => { void client.cancelQueries(); client.clear(); }, [client]);
  return <QueryClientProvider client={client}><FinishedLots canCreate={canCreate} /></QueryClientProvider>;
}

function FinishedLots({ canCreate }: { canCreate: boolean }) {
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [createKey, setCreateKey] = useState(0);
  const [success, setSuccess] = useState<string | null>(null);
  const [editNote, setEditNote] = useState<string | null>(null);
  const recordsTrigger = useRef<HTMLElement | null>(null);
  const openRecords = () => {
    recordsTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditNote(null); setEditingId(null); setRecordsOpen(true);
  };
  return (
    <div className="mx-auto min-w-0 w-full max-w-5xl space-y-6 [overflow-wrap:anywhere]">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1">
          <PageHeader title="Finished Lots" />
        </div>
        <Button type="button" variant="outline" className="min-h-11 self-start sm:shrink-0" onClick={openRecords} aria-haspopup="dialog" data-testid="button-view-recorded-lots">
          <List aria-hidden="true" className="mr-2 h-4 w-4" />View Recorded Lots
        </Button>
      </div>
      {success ? (
        <section role="status" data-testid="status-lot-saved" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-card-border border-l-4 border-l-primary bg-card p-4">
          <p className="text-base">{success}</p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => setSuccess(null)} aria-label="Dismiss" data-testid="button-dismiss-success"><X className="h-4 w-4" /></Button>
          </div>
        </section>
      ) : null}
      {canCreate ? (
        <LotForm key={`create:${createKey}`} idPrefix="create" mode={{ kind: 'create' }} onSaved={() => { setCreateKey((k) => k + 1); setSuccess('Finished lot created successfully!'); }} />
      ) : (
        <Notice title="View only" testId="status-lots-readonly">
          <p>Your role can view finished lots. Creating lots requires recording permission, an admin role, or a sales role with assigned lines.</p>
        </Notice>
      )}
      <Sheet open={recordsOpen} onOpenChange={(o) => { setRecordsOpen(o); if (!o) setEditingId(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-4xl" onCloseAutoFocus={(event) => { event.preventDefault(); recordsTrigger.current?.focus(); }} data-testid="sheet-recorded-lots">
          <SheetHeader>
            <SheetTitle>{editingId ? `Edit finished lot ${editingId}` : 'Recorded Lots'}</SheetTitle>
            <SheetDescription>{editingId ? 'Changes save to this lot only. Your create draft is kept.' : 'Newest recorded first; older records with unknown entry times appear last. Your create draft is kept while this is open.'}</SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-4">
            {editNote && !editingId ? (
              <p role="status" data-testid="status-lot-updated" className="rounded-md border border-l-4 border-l-primary bg-card p-3 text-sm">{editNote}</p>
            ) : null}
            {editingId ? (
              <>
                <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => setEditingId(null)} data-testid="button-back-to-records"><ArrowLeft aria-hidden="true" className="mr-1 h-4 w-4" />Back to records</Button>
                <EditLoader key={`edit:${editingId}`} id={editingId} onClose={() => setEditingId(null)} onSaved={(l) => { setEditingId(null); setEditNote(`Finished lot ${l.id} updated.`); }} />
              </>
            ) : (
              <LotTable onEdit={(id) => { setEditNote(null); setEditingId(id); }} editingId={editingId} />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

/* ---------- Table ---------- */

function LotTable({ onEdit, editingId }: { onEdit: (id: string) => void; editingId: string | null }) {
  const q = useListFinishedLots({ query: { queryKey: getListFinishedLotsQueryKey(), retry: retryPolicy, refetchInterval: ACCESS_REFRESH_MS, staleTime: 0 } });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  const [filter, setFilter] = useState('');
  if (q.isError && (denied || !q.data)) {
    return (
      <ErrorPanel testId={denied ? 'status-lots-forbidden' : 'status-lots-error'} title={denied ? 'Access to finished lots was refused' : 'Could not load finished lots'} err={denied ? undefined : q.error} onRetry={denied ? undefined : () => void q.refetch()}>
        <p>{denied ? 'Your permissions may have changed. They are being refreshed now.' : 'Lots are hidden until they can be loaded again.'}</p>
      </ErrorPanel>
    );
  }
  if (!q.data) {
    return (
      <div aria-busy="true" className="space-y-2" data-testid="status-lots-loading">
        <p className="sr-only" role="status">Loading finished lots</p>
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
      </div>
    );
  }
  const f = filter.trim().toLowerCase();
  const rows = f ? q.data.filter((l) => [l.id, l.product, l.customer, l.shipDate, l.quantity, ...l.batchIds].some((v) => v?.toLowerCase().includes(f))) : q.data;
  return (
    <section aria-labelledby="lots-title" className="min-w-0 max-w-full overflow-hidden rounded-md border border-card-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 id="lots-title" className="text-xl font-semibold">Recorded lots <span className="font-mono text-sm text-muted-foreground">({q.data.length})</span></h2>
        <div className="relative w-full sm:w-72">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Filter lots" placeholder="Filter by lot, product, customer, batch" value={filter} onChange={(e) => setFilter(e.target.value)} className="min-h-11 pl-9" data-testid="input-filter-lots" />
        </div>
      </div>
      {q.isError ? <p role="alert" className="border-b border-border px-5 py-2 text-sm text-destructive">Background refresh failed: {errorMessage(q.error)}. Showing last loaded list.</p> : null}
      {q.data.length === 0 ? (
        <div className="px-5 py-12 text-center" data-testid="status-lots-empty">
          <p className="text-lg font-semibold">No finished lots yet</p>
          <p className="mt-1 text-muted-foreground">Lots you can see will appear here once recorded.</p>
        </div>
      ) : rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-muted-foreground" data-testid="status-lots-nomatch">No lots match "{filter}".</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-base" data-testid="table-lots">
            <thead className="bg-muted/60 font-mono text-xs uppercase tracking-[0.12em] text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3">Lot ID</th>
                <th scope="col" className="px-4 py-3">Product</th>
                <th scope="col" className="px-4 py-3">Customer</th>
                <th scope="col" className="px-4 py-3">Ship date</th>
                <th scope="col" className="px-4 py-3">Quantity</th>
                <th scope="col" className="px-4 py-3">Linked batches</th>
                <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((l) => (
                <tr key={l.id} data-testid={`row-lot-${l.id}`} className={editingId === l.id ? 'bg-accent/40' : undefined}>
                  <td className="px-4 py-3 font-mono font-semibold">{l.id}</td>
                  <td className="px-4 py-3">{show(l.product)}</td>
                  <td className="px-4 py-3">{show(l.customer)}</td>
                  <td className="px-4 py-3 font-mono tabular-nums">{show(l.shipDate)}</td>
                  <td className="px-4 py-3 font-mono">{show(l.quantity)}</td>
                  <td className="px-4 py-3">
                    {l.batchIds.length === 0 ? DASH : (
                      <ul className="flex flex-wrap gap-1">
                        {l.batchIds.map((b) => <li key={b} className="rounded-sm border border-border bg-muted px-2 py-0.5 font-mono text-sm">{b}</li>)}
                      </ul>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {l.canEdit ? (
                      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => onEdit(l.id)} data-testid={`button-edit-lot-${l.id}`}>
                        <Pencil aria-hidden="true" className="mr-1 h-4 w-4" /> Edit
                      </Button>
                    ) : <span className="text-sm text-muted-foreground">View only</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ---------- Edit loader: always fetch current detail first ---------- */

function EditLoader({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: (l: ManagedFinishedLot) => void }) {
  const enc = encodeURIComponent(id);
  const q = useGetFinishedLot(enc, { query: { queryKey: getGetFinishedLotQueryKey(enc), retry: retryPolicy, staleTime: 0, refetchOnWindowFocus: false } });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  const [initial, setInitial] = useState<ManagedFinishedLot | null>(null);
  useEffect(() => { if (q.data && !q.isFetching && !q.isError && !initial) setInitial(q.data); }, [q.data, q.isFetching, q.isError, initial]);
  if (denied || (q.isError && !initial)) {
    const nf = errorStatus(q.error) === 404;
    return (
      <ErrorPanel testId={denied ? 'status-lot-forbidden' : 'status-lot-load-error'} title={denied ? 'Access to this lot was refused' : nf ? 'Lot not found' : 'Could not load this lot'} err={denied || nf ? undefined : q.error} onRetry={denied || nf ? undefined : () => void q.refetch()}>
        <Button type="button" variant="outline" onClick={onClose} className="min-h-11">Close</Button>
      </ErrorPanel>
    );
  }
  if (!initial) return <div aria-busy="true" data-testid="status-lot-loading" className="space-y-2"><p className="sr-only" role="status">Loading lot</p><Skeleton className="h-64 w-full" /></div>;
  if (!initial.canEdit) {
    return <Notice title="You cannot edit this lot" testId="status-lot-not-editable"><p>The server reports this lot is not editable for your account.</p><Button type="button" variant="outline" onClick={onClose} className="min-h-11">Close</Button></Notice>;
  }
  return <LotForm idPrefix="edit" mode={{ kind: 'edit', id }} lot={initial} onClose={onClose} onSaved={onSaved} />;
}

/* ---------- Form ---------- */

function LotForm({ idPrefix, mode, lot, onClose, onSaved }: { idPrefix: string; mode: Mode; lot?: ManagedFinishedLot; onClose?: () => void; onSaved: (l: ManagedFinishedLot) => void }) {
  const isEdit = mode.kind === 'edit';
  const qc = useQueryClient();
  const create = useCreateFinishedLot();
  const update = useUpdateFinishedLot();
  const [id, setId] = useState(lot?.id ?? '');
  const [product, setProduct] = useState(lot?.product ?? '');
  const [customer, setCustomer] = useState(lot?.customer ?? '');
  const [shipDate, setShipDate] = useState(lot?.shipDate ?? '');
  const [quantity, setQuantity] = useState(lot?.quantity ?? '');
  const [batchIds, setBatchIds] = useState<string[]>(lot?.batchIds ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitErr, setSubmitErr] = useState<unknown>(null);
  const pending = create.isPending || update.isPending;
  const nul = (s: string) => (s.trim() === '' ? null : s.trim());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitErr(null);
    const errs: Record<string, string> = {};
    if (!isEdit && !id.trim()) errs.id = 'Lot ID is required.';
    if (!isEdit && !product.trim()) errs.product = 'Product is required.';
    if (!isEdit && !customer.trim()) errs.customer = 'Customer is required.';
    if (!isEdit && !shipDate) errs.shipDate = 'Ship date is required.';
    if (shipDate && !/^\d{4}-\d{2}-\d{2}$/.test(shipDate)) errs.shipDate = 'Use a valid date.';
    if (batchIds.length === 0) errs.batchIds = 'Link at least one batch.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      const saved = isEdit && lot
        ? await update.mutateAsync({ lotId: encodeURIComponent(lot.id), data: { product: nul(product), customer: nul(customer), shipDate: shipDate || null, quantity: nul(quantity), batchIds, version: lot.version } })
        : await create.mutateAsync({ data: { id: id.trim(), product: product.trim(), customer: customer.trim(), shipDate, quantity: nul(quantity), batchIds } });
      qc.setQueryData(getGetFinishedLotQueryKey(encodeURIComponent(saved.id)), saved);
      await Promise.all([
        qc.invalidateQueries({ queryKey: getListFinishedLotsQueryKey() }),
        qc.invalidateQueries({ queryKey: getGetFinishedLotQueryKey(encodeURIComponent(saved.id)) }),
        qc.invalidateQueries({ queryKey: getListFinishedLotBatchChoicesQueryKey() }),
      ]);
      notifyFinishedLotsChanged();
      onSaved(saved);
    } catch (err) {
      setSubmitErr(err); // values retained
    }
  };

  const st = submitErr ? errorStatus(submitErr) : null;
  const hist = isEdit && lot ? (['product', 'customer', 'shipDate', 'quantity'] as const).filter((k) => lot[k] === null) : [];

  return (
    <form onSubmit={submit} noValidate aria-labelledby={`${idPrefix}-lot-form-title`} data-testid={isEdit ? 'form-edit-lot' : 'form-create-lot'} className="rounded-md border border-card-border border-t-4 border-t-primary bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-4 sm:px-6">
        <h2 id={`${idPrefix}-lot-form-title`} className="text-xl font-semibold">{isEdit ? `Edit finished lot ${lot?.id}` : 'Create Finished Lot'}</h2>
        <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">{isEdit ? `Editing / version ${lot?.version}` : 'New record'}</p>
      </div>
      <div className="space-y-5 px-5 py-5 sm:px-6">
        {submitErr ? (
          <div role="alert" data-testid="status-lot-save-error" className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm">
            <p className="font-semibold text-destructive">
              {st === 409 ? 'This lot changed since you opened it, or the ID already exists.' : st === 403 ? 'You are not allowed to save this lot.' : st === 401 ? 'Your session expired.' : 'The lot was not saved.'}
            </p>
            <p className="mt-1 font-mono">{errorMessage(submitErr)}</p>
            <p className="mt-1 text-muted-foreground">Your entries are kept below.</p>
          </div>
        ) : null}
        {hist.length ? (
          <p className="rounded-md border border-border bg-muted px-4 py-3 text-sm" data-testid="text-historical-nulls">
            Historical record: {hist.join(', ')} {hist.length === 1 ? 'was' : 'were'} never recorded. Leaving {hist.length === 1 ? 'it' : 'them'} blank keeps the value unrecorded.
          </p>
        ) : null}
        <div className="grid gap-5 sm:grid-cols-2">
          <Field p={idPrefix} label="Lot ID" required={!isEdit} error={errors.id} hint={isEdit ? 'Lot ID cannot be changed.' : undefined}>
            {(p) => <Input {...p} value={id} onChange={(e) => setId(e.target.value)} readOnly={isEdit} disabled={isEdit} maxLength={200} className="min-h-11 font-mono" data-testid="input-lot-id" />}
          </Field>
          <Field p={idPrefix} label="Product" required={!isEdit} error={errors.product}>
            {(p) => <Input {...p} value={product} onChange={(e) => setProduct(e.target.value)} maxLength={200} className="min-h-11" placeholder={isEdit && lot?.product === null ? 'Not recorded' : undefined} data-testid="input-lot-product" />}
          </Field>
          <Field p={idPrefix} label="Customer" required={!isEdit} error={errors.customer}>
            {(p) => <Input {...p} value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={200} className="min-h-11" placeholder={isEdit && lot?.customer === null ? 'Not recorded' : undefined} data-testid="input-lot-customer" />}
          </Field>
          <Field p={idPrefix} label="Ship date" required={!isEdit} error={errors.shipDate}>
            {(p) => <Input {...p} type="date" value={shipDate} onChange={(e) => setShipDate(e.target.value)} className="min-h-11 font-mono" data-testid="input-lot-ship-date" />}
          </Field>
          <Field p={idPrefix} label="Quantity" error={errors.quantity} hint="Optional free text, for example 150 kg or 500 Bags.">
            {(p) => <Input {...p} value={quantity} onChange={(e) => setQuantity(e.target.value)} maxLength={200} className="min-h-11" placeholder="150 kg" data-testid="input-lot-quantity" />}
          </Field>
        </div>
        <BatchPicker p={idPrefix} value={batchIds} onChange={setBatchIds} error={errors.batchIds} />
      </div>
      <div className="flex flex-wrap gap-3 border-t border-border px-5 py-4 sm:px-6">
        <Button type="submit" className="min-h-11" disabled={pending} data-testid="button-save-lot">{pending ? 'Saving...' : isEdit ? 'Save changes' : 'Create lot'}</Button>
        {onClose ? <Button type="button" variant="outline" className="min-h-11" onClick={onClose} disabled={pending} data-testid="button-cancel-lot">Cancel</Button> : null}
      </div>
    </form>
  );
}

function Field({ p: pre, label, required, error, hint, children }: { p: string; label: string; required?: boolean; error?: string; hint?: string; children: (p: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string; 'aria-required'?: boolean }) => ReactNode }) {
  const fid = `${pre}-f-${label.toLowerCase().replace(/\s+/g, '-')}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={fid} className="text-sm font-semibold">{label}{required ? <span className="text-destructive"> *</span> : <span className="font-normal text-muted-foreground"> (optional)</span>}</Label>
      {children({ id: fid, 'aria-invalid': !!error || undefined, 'aria-describedby': `${fid}-d`, 'aria-required': required || undefined })}
      <div id={`${fid}-d`}>
        {error ? <p className="text-sm font-medium text-destructive">{error}</p> : null}
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
    </div>
  );
}

/* ---------- Batch multi-select ---------- */

function BatchPicker({ p: pre, value, onChange, error }: { p: string; value: string[]; onChange: (v: string[]) => void; error?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const known = useRef(new Map<string, { product: string | null; status: string }>());
  useEffect(() => {
    const t = setTimeout(() => { setQuery(text.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [text]);
  const params = { query: query || undefined, page };
  const q = useListFinishedLotBatchChoices(params, { query: { queryKey: getListFinishedLotBatchChoicesQueryKey(params), enabled: open, retry: retryPolicy, placeholderData: (p) => p } });
  q.data?.items.forEach((i) => known.current.set(i.id, { product: i.product, status: i.status }));
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <fieldset className="space-y-3" aria-describedby={`${pre}-batch-picker-d`}>
      <legend className="text-sm font-semibold">Linked batches <span className="text-destructive">*</span> <span className="font-normal text-muted-foreground">(at least one)</span></legend>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="min-h-11" aria-invalid={!!error} aria-describedby={`${pre}-batch-picker-d`} data-testid="button-select-batches">
            + Select Batches{value.length ? ` (${value.length})` : ''}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label="Select batches" className="w-[min(36rem,calc(100vw-2rem))] max-h-[var(--radix-popover-content-available-height)] space-y-3 overflow-y-auto" data-testid="popover-batch-picker">
      <div className="relative">
        <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search batches" placeholder="Search existing batches by ID or product" value={text} onChange={(e) => setText(e.target.value)} className="min-h-11 pl-9" data-testid="input-search-batches" />
      </div>
      <div className="rounded-md border border-border">
        {q.isError && !q.data ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm" data-testid="status-batch-choices-error">
            <span className="text-destructive">{errorStatus(q.error) === 403 ? 'Batch choices were refused for your account.' : `Could not load batches: ${errorMessage(q.error)}`}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>Try again</Button>
          </div>
        ) : !q.data ? (
          <div className="space-y-1 p-2" aria-busy="true"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
        ) : q.data.items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="status-batch-choices-empty">{query ? `No batches match "${query}".` : 'No batches on this page.'}</p>
        ) : (
          <ul className={`max-h-72 divide-y divide-border overflow-y-auto ${q.isFetching ? 'opacity-60' : ''}`} data-testid="list-batch-choices">
            {q.data.items.map((i) => {
              const on = value.includes(i.id);
              return (
                <li key={i.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/60">
                    <input type="checkbox" checked={on} onChange={() => toggle(i.id)} className="h-4 w-4 accent-[hsl(var(--primary))]" data-testid={`checkbox-batch-${i.id}`} />
                    <span className="font-mono font-semibold">{i.id}</span>
                    <span className="min-w-0 flex-1 truncate text-sm" title={i.product ?? undefined}>{show(i.product)}</span>
                    <span className="rounded-sm border border-border px-2 py-0.5 font-mono text-xs uppercase tracking-wide text-muted-foreground">{i.status}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex items-center justify-between border-t border-border px-3 py-2">
          <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={page <= 1 || q.isFetching} onClick={() => setPage((p) => p - 1)} data-testid="button-batches-prev"><ChevronLeft className="mr-1 h-4 w-4" /> Previous</Button>
          <span className="font-mono text-xs text-muted-foreground">Page {page}</span>
          <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={!q.data?.hasMore || q.isFetching} onClick={() => setPage((p) => p + 1)} data-testid="button-batches-next">Next <ChevronRight className="ml-1 h-4 w-4" /></Button>
        </div>
      </div>
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => setOpen(false)} data-testid="button-done-batches">Done</Button>
        </PopoverContent>
      </Popover>
      <div data-testid="list-selected-batches">
        {value.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {value.map((b) => (
              <li key={b} className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary/30 bg-primary/5 pl-2 pr-1 text-xs" title={known.current.get(b)?.product ?? undefined}>
                <span className="break-all font-mono font-semibold">{b}</span>
                <button type="button" onClick={() => toggle(b)} aria-label={`Unlink batch ${b}`} className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm hover:bg-muted ${focusRing}`} data-testid={`button-unlink-${b}`}><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div id={`${pre}-batch-picker-d`}>{error ? <p className="text-sm font-medium text-destructive" data-testid="error-batches">{error}</p> : null}</div>
    </fieldset>
  );
}
