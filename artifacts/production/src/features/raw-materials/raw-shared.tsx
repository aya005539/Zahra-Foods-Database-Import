import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Check, ChevronLeft, ChevronRight, PackagePlus, Search, Truck } from 'lucide-react';
import {
  getGetRawMaterialQueryKey,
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
  if (s === 409) return `Conflict: ${msg}. A ${what} with this value already exists. Change it and save again, or use the existing record.`;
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
    ]);
}

export function RegisterForm({ kind, onRegistered }: { kind: 'material' | 'supplier'; onRegistered?: (e: RawCatalogEntry) => void }) {
  const mMat = useRegisterRawMaterial();
  const mSup = useRegisterRawSupplier();
  const m = kind === 'material' ? mMat : mSup;
  const invalidate = useInvalidateRaw();
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<RawCatalogEntry | null>(null);
  const id = `register-${kind}`;

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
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
    <form onSubmit={submit} className="space-y-4 rounded-md border border-card-border bg-card p-5" aria-labelledby={`${id}-title`} data-testid={`form-${id}`}>
      <div className="flex items-center gap-2">
        {kind === 'material' ? <PackagePlus className="h-5 w-5 text-primary" aria-hidden="true" /> : <Truck className="h-5 w-5 text-primary" aria-hidden="true" />}
        <h2 id={`${id}-title`} className="text-lg font-semibold">Register {kind}</h2>
      </div>
      <p className="text-sm text-muted-foreground">Registration creates a catalog entry only. No receipt is recorded.</p>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input id={`${id}-name`} value={name} maxLength={500} onChange={(e) => setName(e.target.value)} className="min-h-11" data-testid={`input-${id}-name`} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-notes`}>Notes <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <Textarea id={`${id}-notes`} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} data-testid={`input-${id}-notes`} />
      </div>
      <FormError text={err} testId={`error-${id}`} />
      {done ? (
        <p role="status" data-testid={`status-${id}-saved`} className="flex items-center gap-2 rounded-md bg-primary/10 px-4 py-3 text-sm text-primary">
          <Check className="h-4 w-4" aria-hidden="true" /> Registered "{done.name}". It is now selectable for new receipts.
        </p>
      ) : null}
      <Button type="submit" disabled={m.isPending} className="min-h-11" data-testid={`button-${id}-submit`}>
        {m.isPending ? 'Saving...' : `Register ${kind}`}
      </Button>
    </form>
  );
}

/** Searchable paginated picker that only allows registered entries with a UUID. */
function Picker({ kind, value, onChange }: { kind: 'material' | 'supplier'; value: RawCatalogEntry | null; onChange: (e: RawCatalogEntry | null) => void }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  useEffect(() => setPage(1), [dq]);
  const params = { query: dq || undefined, page };
  const opts = { query: { retry: retryPolicy } };
  const mats = useListRawMaterials(params, { query: { ...opts.query, enabled: kind === 'material', queryKey: getListRawMaterialsQueryKey(params) } });
  const sups = useListRawSuppliers(params, { query: { ...opts.query, enabled: kind === 'supplier', queryKey: getListRawSuppliersQueryKey(params) } });
  const qr = kind === 'material' ? mats : sups;
  const data: RawCatalogPage | undefined = qr.data;
  const items = (data?.items ?? []).filter((e) => e.kind === 'registered' && e.id);
  const tid = `picker-${kind}`;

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
          <SearchBox value={q} onChange={setQ} label={`Search registered ${kind}s`} testId={`input-${tid}-search`} />
          {qr.isLoading ? (
            <ListSkeleton rows={3} />
          ) : qr.isError ? (
            <ErrorPanel title={`Could not load ${kind}s`} err={qr.error} onRetry={() => void qr.refetch()} testId={`error-${tid}`} />
          ) : items.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground" data-testid={`empty-${tid}`}>
              No registered {kind}s on this page. Recorded names cannot be selected; register the {kind} first.
            </p>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {items.map((e) => (
                <li key={e.key}>
                  <button type="button" onClick={() => onChange(e)} className={cn('w-full rounded-md px-3 py-2 text-left hover:bg-muted', focusRing)} data-testid={`button-${tid}-option-${e.id}`}>
                    <EntryName e={e} /> <span className="ml-2 text-xs text-muted-foreground">{e.receiptCount} receipts</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data ? <Pager page={data.page} hasMore={data.hasMore} onPage={setPage} testId={`pager-${tid}`} /> : null}
        </>
      )}
    </fieldset>
  );
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function ReceiptForm({ initialMaterial }: { initialMaterial?: RawCatalogEntry | null }) {
  const m = useCreateRawReceipt();
  const invalidate = useInvalidateRaw();
  const [lotId, setLotId] = useState('');
  const [material, setMaterial] = useState<RawCatalogEntry | null>(initialMaterial?.kind === 'registered' && initialMaterial.id ? initialMaterial : null);
  const [supplier, setSupplier] = useState<RawCatalogEntry | null>(null);
  const [received, setReceived] = useState('');
  const [expiry, setExpiry] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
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
    <form onSubmit={submit} className="raw-receipt-form min-w-0 space-y-4 rounded-md border border-card-border border-t-4 border-t-sidebar-primary bg-card p-5" aria-labelledby="receipt-title" data-testid="form-receipt">
      <h2 id="receipt-title" className="text-lg font-semibold">Record receipt</h2>
      <p className="text-sm text-muted-foreground">Only registered materials and suppliers can be used. Leave a date empty if it was not recorded.</p>
      <div className="space-y-1.5">
        <Label htmlFor="input-receipt-lot">Lot ID</Label>
        <Input id="input-receipt-lot" value={lotId} maxLength={200} onChange={(e) => setLotId(e.target.value)} className="min-h-11 font-mono" data-testid="input-receipt-lot" />
      </div>
      <div className="raw-receipt-columns">
        <Picker kind="material" value={material} onChange={setMaterial} />
        <Picker kind="supplier" value={supplier} onChange={setSupplier} />
      </div>
      <div className="raw-receipt-columns">
        <div className="space-y-1.5">
          <Label htmlFor="input-receipt-received">Received date</Label>
          <Input id="input-receipt-received" type="date" value={received} onChange={(e) => setReceived(e.target.value)} className="min-h-11" data-testid="input-receipt-received" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="input-receipt-expiry">Expiry date</Label>
          <Input id="input-receipt-expiry" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className="min-h-11" data-testid="input-receipt-expiry" />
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
