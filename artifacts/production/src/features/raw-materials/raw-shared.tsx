import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Check, ChevronLeft, ChevronRight, PackagePlus, Plus, Search, Truck } from 'lucide-react';
import {
  getGetRawMaterialQueryKey,
  getGetRawSupplierQueryKey,
  getListRawMaterialGroupsQueryKey,
  getListRawSupplierGroupsQueryKey,
  getListRawMaterialsQueryKey,
  getListRawSuppliersQueryKey,
  useCreateRawReceipt,
  useListRawMaterials,
  useListRawSuppliers,
  useRegisterRawMaterial,
  useRegisterRawSupplier,
  type AccessContext,
  type RawCatalogEntry,
  type RawCatalogPage,
} from '@workspace/api-client-react';
import { errorMessage, errorStatus, retryPolicy } from '@/app/session';
import { ErrorPanel, focusRing } from '@/features/batches/batch-shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import './raw-materials.css';

export const canReadRaw = (a: AccessContext) => a.active && (a.role === 'admin' || a.lines.length > 0);
export const canManageRaw = (a: AccessContext) => a.active && a.canManageAccess;
export const accessKey = (a: AccessContext) => JSON.stringify([a.subject, a.version, a.role, a.active, a.lines]);

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function detailHref(key: string) {
  return `/raw-materials/detail?key=${encodeURIComponent(key)}`;
}

export function Unknown({ label = 'Not recorded' }: { label?: string }) {
  return <span className="italic text-muted-foreground">{label}</span>;
}

/** Shows the exact recorded string, or an explicit unknown marker for null. */
export function Val({ v, label, mono }: { v: string | null | undefined; label?: string; mono?: boolean }) {
  if (v === null || v === undefined) return <Unknown label={label} />;
  return <span className={cn('whitespace-pre-wrap break-words', mono && 'font-mono text-sm')}>{v}</span>;
}

export function KindBadge({ kind }: { kind: RawCatalogEntry['kind'] }) {
  return kind === 'registered' ? (
    <span className="inline-flex items-center rounded-sm border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.12em] text-primary">
      Registered
    </span>
  ) : (
    <span className="inline-flex items-center rounded-sm border border-dashed border-foreground/40 bg-accent/60 px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.12em] text-accent-foreground">
      Recorded name
    </span>
  );
}

export function EntryName({ e }: { e: RawCatalogEntry }) {
  return e.name === null ? <Unknown label="Name not recorded" /> : <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] font-semibold">{e.name === '' ? '(empty recorded name)' : e.name.trim() === '' ? `(whitespace-only recorded name: ${JSON.stringify(e.name)})` : e.name}</span>;
}

export function SectionNav({ current }: { current: 'materials' | 'suppliers' }) {
  const item = (href: string, label: string, k: typeof current) => (
    <Link
      href={href}
      aria-current={current === k ? 'page' : undefined}
      data-testid={`link-raw-tab-${k}`}
      className={cn(
        'inline-flex min-h-11 items-center rounded-md border px-4 font-medium',
        focusRing,
        current === k ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:bg-muted',
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Raw materials section" className="flex flex-wrap gap-2">
      {item('/raw-materials', 'Materials', 'materials')}
      {item('/raw-materials/suppliers', 'Suppliers', 'suppliers')}
    </nav>
  );
}

export function Pager({ page, hasMore, onPage, testId }: { page: number; hasMore: boolean; onPage: (p: number) => void; testId: string }) {
  if (page <= 1 && !hasMore) return null;
  return (
    <div className="flex items-center justify-between gap-3 pt-2" data-testid={testId}>
      <Button type="button" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)} data-testid={`button-${testId}-prev`}>
        <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" /> Previous
      </Button>
      <span className="font-mono text-sm text-muted-foreground">Page {page}</span>
      <Button type="button" variant="outline" disabled={!hasMore} onClick={() => onPage(page + 1)} data-testid={`button-${testId}-next`}>
        Next <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" data-testid="status-loading">
      <span className="sr-only" role="status">Loading</span>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  );
}

export function EmptyState({ title, children, testId }: { title: string; children?: ReactNode; testId: string }) {
  return (
    <div role="status" data-testid={testId} className="rounded-md border-2 border-dashed border-border bg-card/60 px-6 py-10 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children ? <div className="mx-auto mt-2 max-w-md text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export function SearchBox({ value, onChange, label, testId, placeholder }: { value: string; onChange: (v: string) => void; label: string; testId: string; placeholder?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={testId}>{label}</Label>
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input id={testId} type="search" value={value} maxLength={500} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="min-h-11 pl-9" data-testid={testId} />
      </div>
    </div>
  );
}

function saveError(err: unknown, what: string) {
  const s = errorStatus(err);
  const msg = errorMessage(err);
  if (s === 409) return `Conflict: ${msg}`;
  if (s === 401 || s === 403) return `You are not allowed to do this (${msg}). Only active admins can register.`;
  return msg;
}

function FormError({ text, testId }: { text: string | null; testId: string }) {
  if (!text) return null;
  return (
    <p role="alert" data-testid={testId} className="rounded-md border border-destructive/50 border-l-4 border-l-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">
      {text}
    </p>
  );
}

function useInvalidateRaw() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: getListRawMaterialsQueryKey() }),
      qc.invalidateQueries({ queryKey: getListRawSuppliersQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetRawMaterialQueryKey() }),
      qc.invalidateQueries({ queryKey: getListRawMaterialGroupsQueryKey() }),
      qc.invalidateQueries({ queryKey: getListRawSupplierGroupsQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetRawSupplierQueryKey() }),
    ]);
}

export function RegisterForm({ kind, onRegistered, compact }: { kind: 'material' | 'supplier'; onRegistered?: (e: RawCatalogEntry) => void; compact?: boolean }) {
  const mMat = useRegisterRawMaterial();
  const mSup = useRegisterRawSupplier();
  const m = kind === 'material' ? mMat : mSup;
  const invalidate = useInvalidateRaw();
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<RawCatalogEntry | null>(null);
  const uid = useId().replace(/:/g, '');
  const id = `register-${kind}`;
  const did = `${id}-${uid}`;
  const tid = compact ? `${id}-dialog` : id;

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    // Dialog content is portalled but React events still bubble to an enclosing form; stop that here.
    ev.stopPropagation();
    if (m.isPending) return;
    setDone(null);
    if (!name.trim()) return setErr('Name is required.');
    setErr(null);
    const data = { name, notes: notes === '' ? null : notes };
    m.mutate(
      { data },
      {
        onSuccess: (e) => {
          setDone(e);
          setName('');
          setNotes('');
          void invalidate();
          onRegistered?.(e);
        },
        onError: (e) => setErr(saveError(e, kind)),
      },
    );
  };

  return (
    <form onSubmit={submit} className={cn('space-y-4', !compact && 'rounded-md border border-card-border bg-card p-5')} aria-labelledby={compact ? undefined : `${did}-title`} aria-label={compact ? `Register ${kind}` : undefined} data-testid={`form-${tid}`}>
      {compact ? null : (
        <>
          <div className="flex items-center gap-2">
            {kind === 'material' ? <PackagePlus className="h-5 w-5 text-primary" aria-hidden="true" /> : <Truck className="h-5 w-5 text-primary" aria-hidden="true" />}
            <h2 id={`${did}-title`} className="text-lg font-semibold">Register {kind}</h2>
          </div>
          <p className="text-sm text-muted-foreground">Registration creates a catalog entry only. No receipt is recorded.</p>
        </>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`${did}-name`}>Name</Label>
        <Input id={`${did}-name`} value={name} maxLength={500} onChange={(e) => setName(e.target.value)} className="min-h-11" data-testid={`input-${tid}-name`} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${did}-notes`}>Notes <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <Textarea id={`${did}-notes`} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} data-testid={`input-${tid}-notes`} />
      </div>
      <FormError text={err} testId={`error-${tid}`} />
      {done && !compact ? (
        <p role="status" data-testid={`status-${tid}-saved`} className="flex items-center gap-2 rounded-md bg-primary/10 px-4 py-3 text-sm text-primary">
          <Check className="h-4 w-4" aria-hidden="true" /> Registered "{done.name}". It is now selectable for new receipts.
        </p>
      ) : null}
      <Button type="submit" disabled={m.isPending} className="min-h-11" data-testid={`button-${tid}-submit`}>
        {m.isPending ? 'Saving...' : `Register ${kind}`}
      </Button>
    </form>
  );
}

/** Paginated catalog list whose page resets synchronously when the debounced query changes (no stale page). */
export function useCatalogBrowse(kind: 'material' | 'supplier', q: string, opts: { enabled?: boolean; registeredOnly?: boolean } = {}) {
  const dq = useDebounced(q);
  const [pg, setPg] = useState<{ q: string; page: number }>({ q: dq, page: 1 });
  const page = pg.q === dq ? pg.page : 1;
  const setPage = (p: number) => setPg({ q: dq, page: p });
  const params = { query: dq || undefined, page, ...(opts.registeredOnly ? { registeredOnly: 'true' as const } : {}) };
  const enabled = opts.enabled ?? true;
  const mats = useListRawMaterials(params, { query: { retry: retryPolicy, enabled: enabled && kind === 'material', queryKey: getListRawMaterialsQueryKey(params) } });
  const sups = useListRawSuppliers(params, { query: { retry: retryPolicy, enabled: enabled && kind === 'supplier', queryKey: getListRawSuppliersQueryKey(params) } });
  const qr = kind === 'material' ? mats : sups;
  return { qr, data: qr.data as RawCatalogPage | undefined, page, setPage, dq, pending: q !== dq };
}

function moveActive(ev: KeyboardEvent, count: number, active: number, setActive: (n: number) => void, choose: (i: number) => void) {
  if (count === 0) return false;
  if (ev.key === 'ArrowDown') setActive(active < 0 ? 0 : Math.min(count - 1, active + 1));
  else if (ev.key === 'ArrowUp') setActive(active <= 0 ? 0 : active - 1);
  else if (ev.key === 'Home') setActive(0);
  else if (ev.key === 'End') setActive(count - 1);
  else if (ev.key === 'Enter' && active >= 0 && active < count) choose(active);
  else return false;
  ev.preventDefault();
  return true;
}

/** Browsable, searchable picker of registered entries (server filters registeredOnly before paging). */
function Picker({ kind, value, onChange, formId }: { kind: 'material' | 'supplier'; value: RawCatalogEntry | null; onChange: (e: RawCatalogEntry | null) => void; formId: string }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(-1);
  const [adding, setAdding] = useState(false);
  const { qr, data, page, setPage, dq } = useCatalogBrowse(kind, q, { enabled: !value, registeredOnly: true });
  const items = (data?.items ?? []).filter((e) => e.kind === 'registered' && e.id);
  const pageKey = `${dq}|${page}|${items.map((e) => e.key).join(',')}`;
  const lastKey = useRef(pageKey);
  if (lastKey.current !== pageKey) {
    lastKey.current = pageKey;
    if (active !== -1) setActive(-1);
  }
  const tid = `picker-${kind}`;
  const base = `${tid}-${formId}`;
  const listId = `${base}-list`;
  const optId = (i: number) => `${base}-opt-${i}`;
  const choose = (i: number) => { const e = items[i]; if (e) onChange(e); };

  return (
    <fieldset className="min-w-0 space-y-2 rounded-md border border-border p-3" data-testid={tid}>
      <legend className="px-1 text-sm font-semibold capitalize">{kind}</legend>
      {value ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-primary/10 px-3 py-2">
          <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]" data-testid={`text-${tid}-selected`}><EntryName e={value} /> <span className="font-mono text-xs text-muted-foreground">{value.id}</span></span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} data-testid={`button-${tid}-clear`}>Change</Button>
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={`${base}-search`}>Search registered {kind}s</Label>
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id={`${base}-search`}
                type="search"
                role="combobox"
                aria-expanded={items.length > 0}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={active >= 0 && items[active] ? optId(active) : undefined}
                value={q}
                maxLength={500}
                placeholder="Type to filter, or browse below"
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(ev) => moveActive(ev, items.length, active, setActive, choose)}
                className="min-h-11 pl-9"
                data-testid={`input-${tid}-search`}
              />
            </div>
          </div>
          {qr.isLoading ? (
            <ListSkeleton rows={3} />
          ) : qr.isError ? (
            <ErrorPanel title={`Could not load ${kind}s`} err={qr.error} onRetry={() => void qr.refetch()} testId={`error-${tid}`} />
          ) : items.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground" role="status" data-testid={`empty-${tid}`}>
              {dq ? `No registered ${kind}s contain "${dq}".` : `No registered ${kind}s yet.`} Recorded names cannot be selected; register the {kind} first.
            </p>
          ) : (
            <ul id={listId} role="listbox" aria-label={`Registered ${kind}s, page ${page}`} className="max-h-56 space-y-1 overflow-y-auto">
              {items.map((e, i) => (
                <li
                  key={e.key}
                  id={optId(i)}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => choose(i)}
                  onMouseEnter={() => setActive(i)}
                  className={cn('cursor-pointer rounded-md px-3 py-2 text-left', i === active ? 'bg-primary/15 ring-1 ring-primary/40' : 'hover:bg-muted')}
                  data-testid={`button-${tid}-option-${e.id}`}
                >
                  <EntryName e={e} /> <span className="ml-2 text-xs text-muted-foreground">{e.receiptCount} receipts</span>
                </li>
              ))}
            </ul>
          )}
          {data && !qr.isError ? <Pager page={page} hasMore={data.hasMore} onPage={setPage} testId={`pager-${tid}`} /> : null}
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)} className="min-h-9" data-testid={`button-${tid}-new`}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> New {kind}
          </Button>
        </>
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent data-testid={`dialog-new-${kind}`}>
          <DialogHeader>
            <DialogTitle>New {kind}</DialogTitle>
            <DialogDescription>Registers a catalog entry and selects it for this receipt. Nothing else on the receipt changes.</DialogDescription>
          </DialogHeader>
          {adding ? (
            <RegisterForm
              kind={kind}
              compact
              onRegistered={(e) => {
                onChange(e);
                setAdding(false);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </fieldset>
  );
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function ReceiptForm({ initialMaterial, initialSupplier }: { initialMaterial?: RawCatalogEntry | null; initialSupplier?: RawCatalogEntry | null }) {
  const m = useCreateRawReceipt();
  const invalidate = useInvalidateRaw();
  const [lotId, setLotId] = useState('');
  const [material, setMaterial] = useState<RawCatalogEntry | null>(initialMaterial?.kind === 'registered' && initialMaterial.id ? initialMaterial : null);
  const [supplier, setSupplier] = useState<RawCatalogEntry | null>(initialSupplier?.kind === 'registered' && initialSupplier.id ? initialSupplier : null);
  const [received, setReceived] = useState('');
  const [expiry, setExpiry] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const fid = useId().replace(/:/g, '');

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (ev.target !== ev.currentTarget) return;
    setSaved(null);
    if (!lotId.trim()) return setErr('Lot ID is required.');
    if (!material?.id || !supplier?.id) return setErr('Select a registered material and a registered supplier.');
    if ((received && !DATE_RE.test(received)) || (expiry && !DATE_RE.test(expiry))) return setErr('Dates must be YYYY-MM-DD.');
    setErr(null);
    m.mutate(
      { data: { lotId, materialId: material.id, supplierId: supplier.id, receivedDate: received || null, expiryDate: expiry || null } },
      {
        onSuccess: (r) => {
          setSaved(r.lotId);
          setLotId('');
          setReceived('');
          setExpiry('');
          void invalidate();
        },
        onError: (e) => setErr(saveError(e, 'receipt lot')),
      },
    );
  };

  return (
    <form onSubmit={submit} className="raw-receipt-form min-w-0 space-y-4 rounded-md border border-card-border border-t-4 border-t-sidebar-primary bg-card p-5" aria-labelledby={`receipt-title-${fid}`} data-testid="form-receipt">
      <h2 id={`receipt-title-${fid}`} className="text-lg font-semibold">Record receipt</h2>
      <p className="text-sm text-muted-foreground">Only registered materials and suppliers can be used. Leave a date empty if it was not recorded.</p>
      <div className="space-y-1.5">
        <Label htmlFor={`lot-${fid}`}>Lot ID</Label>
        <Input id={`lot-${fid}`} value={lotId} maxLength={200} onChange={(e) => setLotId(e.target.value)} className="min-h-11 font-mono" data-testid={`lot-${fid}`} />
      </div>
      <div className="raw-receipt-columns">
        <Picker kind="material" value={material} onChange={setMaterial} formId={fid} />
        <Picker kind="supplier" value={supplier} onChange={setSupplier} formId={fid} />
      </div>
      <div className="raw-receipt-columns">
        <div className="space-y-1.5">
          <Label htmlFor={`rec-${fid}`}>Received date</Label>
          <Input id={`rec-${fid}`} type="date" value={received} onChange={(e) => setReceived(e.target.value)} className="min-h-11" data-testid={`rec-${fid}`} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`exp-${fid}`}>Expiry date</Label>
          <Input id={`exp-${fid}`} type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className="min-h-11" data-testid={`exp-${fid}`} />
        </div>
      </div>
      <FormError text={err} testId="error-receipt" />
      {saved ? (
        <p role="status" data-testid="status-receipt-saved" className="flex items-center gap-2 rounded-md bg-primary/10 px-4 py-3 text-sm text-primary">
          <Check className="h-4 w-4" aria-hidden="true" /> Receipt for lot <span className="font-mono">{saved}</span> saved.
        </p>
      ) : null}
      <Button type="submit" disabled={m.isPending} className="min-h-11" data-testid="button-receipt-submit">
        {m.isPending ? 'Saving...' : 'Save receipt'}
      </Button>
    </form>
  );
}

/**
 * Text filter with browse suggestions on focus. Suggestions mix registered and recorded names;
 * choosing one only fills the text. The filter keeps its "contains" meaning and blur never forces a value.
 */
export function SuggestBox({ kind, value, onChange, label, testId }: { kind: 'material' | 'supplier'; value: string; onChange: (v: string) => void; label: string; testId: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const { qr, data, page, setPage, dq } = useCatalogBrowse(kind, value, { enabled: open });
  const items = (data?.items ?? []).filter((e) => e.name !== null && e.name.trim() !== '');
  const uniq = items.filter((e, i) => items.findIndex((x) => x.name === e.name) === i);
  const key = `${dq}|${page}|${uniq.length}`;
  const last = useRef(key);
  if (last.current !== key) {
    last.current = key;
    if (active !== -1) setActive(-1);
  }
  const listId = `${testId}-suggestions`;
  const choose = (i: number) => {
    const e = uniq[i];
    if (e?.name != null) onChange(e.name);
    setOpen(false);
  };
  return (
    <div
      className="relative space-y-1.5"
      onBlur={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setOpen(false); }}
    >
      <Label htmlFor={testId}>{label}</Label>
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={testId}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 && uniq[active] ? `${listId}-${active}` : undefined}
          value={value}
          maxLength={500}
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onChange={(e) => { onChange(e.target.value); setOpen(true); }}
          onKeyDown={(ev) => {
            if (ev.key === 'Escape') { if (open) { ev.preventDefault(); setOpen(false); } return; }
            if (!open && ev.key === 'ArrowDown') { setOpen(true); ev.preventDefault(); return; }
            if (open) moveActive(ev, uniq.length, active, setActive, choose);
          }}
          className="min-h-11 pl-9"
          data-testid={testId}
        />
      </div>
      {open ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1 rounded-md border border-border bg-popover p-2 shadow-lg" data-testid={`${testId}-popover`}>
          <p className="px-2 pb-1 text-xs text-muted-foreground">Suggestions fill the text. Results match any name containing it.</p>
          {qr.isLoading ? (
            <ListSkeleton rows={2} />
          ) : qr.isError ? (
            <p role="alert" className="px-2 py-2 text-sm text-destructive">Suggestions unavailable: {errorMessage(qr.error)}</p>
          ) : uniq.length === 0 ? (
            <p role="status" className="px-2 py-2 text-sm text-muted-foreground">No names {dq ? `contain "${dq}"` : 'yet'}.</p>
          ) : (
            <ul id={listId} role="listbox" aria-label={`${label} suggestions, page ${page}`} className="max-h-56 overflow-y-auto">
              {uniq.map((e, i) => (
                <li
                  key={e.key}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => choose(i)}
                  onMouseEnter={() => setActive(i)}
                  className={cn('flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-sm', i === active ? 'bg-primary/15' : 'hover:bg-muted')}
                  data-testid={`option-${testId}-${e.key}`}
                >
                  <EntryName e={e} />
                  <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{e.kind === 'registered' ? 'Registered' : 'Recorded'}</span>
                </li>
              ))}
            </ul>
          )}
          {data && !qr.isError ? (
            <div onMouseDown={(ev) => ev.preventDefault()}>
              <Pager page={page} hasMore={data.hasMore} onPage={setPage} testId={`pager-${testId}`} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
