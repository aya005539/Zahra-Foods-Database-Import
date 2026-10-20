import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronLeft, Save } from 'lucide-react';
import {
  getGetBatchRegistrationChoicesQueryKey,
  getListProductionBatchesQueryKey,
  useCreateProductionBatch,
  useGetBatchRegistrationChoices,
  type AccessContext,
  type BatchRegistrationInput,
  type GetBatchRegistrationChoices200,
  type ProductionBatch,
} from '@workspace/api-client-react';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { AccessGate } from '@/app/access-gate';
import { errorMessage, errorStatus, retryPolicy } from '@/app/session';
import { ErrorPanel, focusRing, useRefreshAccessOnDenied } from './batch-shared';
import { RegistrationBadge, formatInstant } from './registration';
import { EMPTY_USAGE_ERRORS, RawMaterialUsageEditor, applyUsageFieldError, hasUsageErrors, newUsageRow, usagePayload, validateUsage, type UsageErrors, type UsageRow, type UsageRowError } from './raw-material-usage';

export function BatchNewPage() {
  useDocumentTitle('Register a batch');
  return <AccessGate>{(access) => <BatchNew access={access} />}</AccessGate>;
}

const inputCls = `block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base text-foreground aria-[invalid=true]:border-destructive ${focusRing}`;
const QTY_RE = /^\d+(?:\.\d+)?$/;
const LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

type Mode = 'draft' | 'complete';
interface FormState {
  batchId: string;
  lineId: string;
  product: string;
  shift: string;
  quantityKg: string;
  productionLocal: string;
  expiryDate: string;
  timeDisambiguation: '' | 'earlier' | 'later';
}
const EMPTY: FormState = { batchId: '', lineId: '', product: '', shift: '', quantityKg: '', productionLocal: '', expiryDate: '', timeDisambiguation: '' };
type Errors = Partial<Record<keyof FormState | 'form', string>>;

function newKey() {
  return crypto.randomUUID();
}

function normLocal(v: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? `${v}:00` : v;
}

function buildPayload(f: FormState, mode: Mode, lineId: string, usage: UsageRow[]): Omit<BatchRegistrationInput, 'requestKey'> {
  const p: Omit<BatchRegistrationInput, 'requestKey'> = { mode, batchId: f.batchId.trim(), lineId: Number(lineId), rawMaterialUsage: usagePayload(usage) };
  if (f.product) p.product = f.product;
  if (f.shift === 'Morning Shift' || f.shift === 'Evening Shift') p.shift = f.shift;
  if (f.quantityKg.trim()) p.quantityKg = f.quantityKg.trim();
  if (f.productionLocal.trim()) p.productionLocal = normLocal(f.productionLocal.trim());
  if (f.expiryDate) p.expiryDate = f.expiryDate;
  if (p.productionLocal && f.timeDisambiguation) p.timeDisambiguation = f.timeDisambiguation;
  return p;
}

function validate(f: FormState, mode: Mode, lineId: string, products: string[]): Errors {
  const e: Errors = {};
  if (!f.batchId.trim()) e.batchId = 'Enter the batch identifier.';
  else if (f.batchId.trim().length > 200) e.batchId = 'Batch identifier must be 200 characters or fewer.';
  if (!lineId) e.lineId = 'Choose the production line.';
  const q = f.quantityKg.trim();
  if (q && (!QTY_RE.test(q) || !/[1-9]/.test(q) || q.split('.')[0].length > 131072 || (q.split('.')[1]?.length ?? 0) > 16383)) e.quantityKg = 'Enter a positive decimal quantity in kg (no signs, exponent notation or commas).';
  const t = f.productionLocal.trim();
  if (t && !LOCAL_RE.test(t)) e.productionLocal = 'Enter a full date and time.';
  if (f.product && !products.includes(f.product)) e.product = 'Choose a product from the list.';
  if (mode === 'complete') {
    if (!f.product.trim()) e.product ??= 'Required to record as complete.';
    if (!f.shift) e.shift = 'Required to record as complete.';
    if (!q) e.quantityKg ??= 'Required to record as complete.';
    if (!t) e.productionLocal ??= 'Required to record as complete.';
  }
  return e;
}

function BatchNew({ access }: { access: AccessContext }) {
  const qc = useQueryClient();
  const choices = useGetBatchRegistrationChoices({ query: { queryKey: getGetBatchRegistrationChoicesQueryKey(), retry: retryPolicy, staleTime: 30_000 } });
  const denied = useRefreshAccessOnDenied(choices.error, choices.isError);

  const header = (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link href="/production/batches" className={`inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`} data-testid="link-back-batches">
          <ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" /> Batch records
        </Link>
      </nav>
      <PageHeader
        eyebrow="Zahra Foods / Production / Register"
        title="Register a batch"
        description="Record a batch as it was actually produced. Save a draft if some facts are not known yet; missing fields stay visibly marked. Entry time is recorded automatically by the server."
      />
    </>
  );

  let body: ReactNode;
  if (!access.canRecord) {
    body = (
      <Notice title="You cannot record production" testId="status-cannot-record">
        <p>Your account does not have permission to register batches. Ask an administrator if this is wrong.</p>
      </Notice>
    );
  } else if (choices.isError) {
    body = (
      <ErrorPanel
        testId={denied ? 'status-choices-forbidden' : 'status-choices-error'}
        title={denied ? 'Access to batch registration was refused' : 'Could not load registration choices'}
        err={denied ? undefined : choices.error}
        onRetry={denied ? undefined : () => void choices.refetch()}
      >
        <p>{denied ? 'Your permissions may have changed. They are being refreshed now.' : 'The form needs your lines and products before it can be used.'}</p>
      </ErrorPanel>
    );
  } else if (!choices.data) {
    body = (
      <div aria-busy="true" className="space-y-3" data-testid="status-choices-loading">
        <p className="sr-only" role="status">Loading registration choices</p>
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14 w-full" />)}
      </div>
    );
  } else if (choices.data.lines.length === 0) {
    body = (
      <Notice title="No line available for recording" testId="status-choices-no-lines">
        <p>You are not assigned to any line you can record on. An administrator must assign one first.</p>
      </Notice>
    );
  } else {
    body = <RegistrationForm access={access} choices={choices.data} onSaved={() => void qc.invalidateQueries({ queryKey: getListProductionBatchesQueryKey() })} />;
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      {header}
      {body}
    </div>
  );
}

function Field({ id, label, hint, error, optional, children }: { id: string; label: string; hint?: string; error?: string; optional?: boolean | 'always'; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
        {optional ? <span className="ml-2 font-normal text-muted-foreground">{optional === 'always' ? '(optional)' : '(needed for complete)'}</span> : null}
      </label>
      {hint ? <p id={`${id}-hint`} className="mb-1 text-sm text-muted-foreground">{hint}</p> : null}
      {children}
      {error ? <p id={`${id}-err`} className="mt-1 text-sm font-semibold text-destructive" data-testid={`error-${id}`}>{error}</p> : null}
    </div>
  );
}

function describedBy(id: string, hint: boolean, err?: string) {
  const parts = [hint ? `${id}-hint` : '', err ? `${id}-err` : ''].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

function RegistrationForm({ access, choices, onSaved }: { access: AccessContext; choices: GetBatchRegistrationChoices200; onSaved: () => void }) {
  const create = useCreateProductionBatch();
  const soleLine = choices.lines.length === 1 ? choices.lines[0] : null;
  const [f, setF] = useState<FormState>({ ...EMPTY, lineId: soleLine ? String(soleLine.id) : '' });
  const [errors, setErrors] = useState<Errors>({});
  const [askDisambiguation, setAskDisambiguation] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [saved, setSaved] = useState<ProductionBatch | null>(null);
  const [pending, setPending] = useState(false);
  const [usage, setUsage] = useState<UsageRow[]>(() => [newUsageRow()]);
  const [usageErrors, setUsageErrors] = useState<UsageErrors>(EMPTY_USAGE_ERRORS);
  const changeUsage = (rows: UsageRow[]) => { setUsage(rows); setErrors((e) => ({ ...e, form: undefined })); };
  const clearUsageError = (i: number, field?: keyof UsageRowError) => setUsageErrors((u) => {
    if (!field) return { list: undefined, rows: {} }; // row removed: indices shift, drop stale row errors
    const rows = { ...u.rows, [i]: { ...u.rows[i], [field]: undefined } };
    return { list: undefined, rows };
  });
  const pendingRef = useRef(false);
  const lastSent = useRef<{ sig: string; key: string } | null>(null);
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;

  const lineId = soleLine ? String(soleLine.id) : choices.lines.some((l) => String(l.id) === f.lineId) ? f.lineId : '';
  const noProducts = choices.products.length === 0;
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((p) => ({ ...p, [k]: v, ...(k === 'productionLocal' ? { timeDisambiguation: '' as const } : {}) }));
    if (k === 'productionLocal') setAskDisambiguation(false);
    setErrors((e) => ({ ...e, [k]: undefined, form: undefined }));
  };

  const submit = async (mode: Mode) => {
    if (pendingRef.current) return;
    const v = validate(f, mode, lineId, choices.products);
    if (mode === 'complete' && noProducts) v.product = 'No products are available for your lines, so a complete record cannot be saved. Save a draft instead.';
    if (askDisambiguation && f.productionLocal && !f.timeDisambiguation) v.timeDisambiguation = 'Choose which occurrence of this time is meant.';
    const ue = validateUsage(usage);
    if (Object.values(v).some(Boolean) || hasUsageErrors(ue)) {
      setErrors({ ...v, form: 'Nothing was saved. Fix the marked fields.' });
      setUsageErrors(ue);
      return;
    }
    setUsageErrors(EMPTY_USAGE_ERRORS);
    const body = buildPayload(f, mode, lineId, usage);
    const sig = JSON.stringify(body);
    // Same payload after an uncertain/failed attempt reuses the key; any edit gets a new key.
    const key = lastSent.current && lastSent.current.sig === sig ? lastSent.current.key : newKey();
    lastSent.current = { sig, key };
    pendingRef.current = true;
    setPending(true);
    setErrors({});
    setUncertain(false);
    try {
      const res = await create.mutateAsync({ data: { ...body, requestKey: key } });
      setSaved(res);
      onSaved();
    } catch (err) {
      const s = errorStatus(err);
      const data = err && typeof err === 'object' && 'data' in err ? (err as { data: unknown }).data : null;
      const fe = data && typeof data === 'object' && 'fieldErrors' in data ? ((data as { fieldErrors: Record<string, string> }).fieldErrors ?? {}) : {};
      const next: Errors = {};
      const nextUsage: UsageErrors = { rows: {} };
      for (const [k, msg] of Object.entries(fe)) {
        if (applyUsageFieldError(nextUsage, k, msg)) continue;
        if (k in EMPTY) next[k as keyof FormState] = msg;
        else next.form = `${next.form ? `${next.form} ` : ''}${msg}`;
      }
      if ('timeDisambiguation' in fe || /ambiguous|earlier|later|twice/i.test(fe.productionLocal ?? '')) setAskDisambiguation(true);
      if (s === null || s >= 500) {
        setUncertain(true);
        next.form = 'The server did not confirm the save. The batch may or may not have been recorded. Submit again without changes to safely retry the same request.';
      } else if (s === 401 || s === 403) {
        next.form = 'Recording access was refused or changed. Check with your administrator before submitting a different record; a previous save attempt may already have succeeded.';
      } else {
        next.form = `${next.form ? `${next.form} ` : ''}Nothing was saved by this request. ${Object.keys(fe).length ? 'Fix the marked fields.' : errorMessage(err)}`;
      }
      setErrors(next);
      setUsageErrors(nextUsage);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  if (saved) {
    return (
      <section role="status" className="space-y-4 rounded-md border border-card-border border-l-4 border-l-primary bg-card p-5 sm:p-6" data-testid="status-saved">
        <div className="flex items-start gap-3">
          <CheckCircle2 aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
          <div className="space-y-2">
            <h2 className="text-lg font-semibold">
              Batch <span className="font-mono">{saved.batchId}</span> saved as {saved.registrationState === 'draft' ? 'a draft' : saved.registrationState === 'approved' ? 'approved automatically' : 'pending review'}
            </h2>
            <RegistrationBadge state={saved.registrationState} />
            {saved.missingFields.length ? <p className="text-sm text-muted-foreground">Still missing: {saved.missingFields.join(', ')}</p> : null}
            <p className="text-sm text-muted-foreground">Entered {formatInstant(saved.enteredInstant, saved.timezone ?? choices.timezone)}. It has not been approved. Open the saved batch to make authorized edits.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href={`/production/batches/${encodeURIComponent(saved.batchId)}/view`} className={`inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground ${focusRing}`} data-testid="link-saved-batch">
            View saved batch
          </Link>
          <Button type="button" variant="outline" className="min-h-11" data-testid="button-register-another" onClick={() => { setSaved(null); setF({ ...EMPTY, lineId: f.lineId }); setUsage([newUsageRow()]); setUsageErrors(EMPTY_USAGE_ERRORS); lastSent.current = null; }}>
            Register another
          </Button>
        </div>
      </section>
    );
  }

  const onSubmit = (e: FormEvent) => { e.preventDefault(); void submit('complete'); };
  const err = errors;

  return (
    <form onSubmit={onSubmit} noValidate aria-busy={pending} className="space-y-6 rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-register-batch">
      {err.form ? (
        <p role="alert" className={`rounded-md border-l-4 px-4 py-3 text-sm font-semibold ${uncertain ? 'border-l-amber-600 bg-muted' : 'border-l-destructive bg-muted text-destructive'}`} data-testid="text-form-error">{err.form}</p>
      ) : null}
      {noProducts ? (
        <Notice title="No products on record for your lines" testId="status-no-products">
          <p>Products come from batch history on your lines. None were found, so a complete record cannot be saved. You can still save a draft with the batch identifier, line and raw-material lot usage.</p>
        </Notice>
      ) : null}

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id={id('batchId')} label="Batch identifier" error={err.batchId}>
          <input id={id('batchId')} maxLength={200} autoComplete="off" className={`${inputCls} font-mono`} value={f.batchId} onChange={(e) => set('batchId', e.target.value)} aria-invalid={!!err.batchId} aria-describedby={describedBy(id('batchId'), false, err.batchId)} required data-testid="input-batch-id" />
        </Field>
        <Field id={id('lineId')} label="Production line" error={err.lineId}>
          {soleLine ? (
            <p id={id('lineId')} className="flex min-h-11 items-center rounded-md border-2 border-dashed border-input px-3" data-testid="text-sole-line">{soleLine.name}</p>
          ) : (
            <select id={id('lineId')} className={inputCls} value={f.lineId} onChange={(e) => set('lineId', e.target.value)} aria-invalid={!!err.lineId} aria-describedby={describedBy(id('lineId'), false, err.lineId)} required data-testid="select-line">
              <option value="">Select a line</option>
              {choices.lines.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
            </select>
          )}
        </Field>
        <Field id={id('product')} label="Product" optional error={err.product}>
          <select id={id('product')} disabled={noProducts} className={inputCls} value={f.product} onChange={(e) => set('product', e.target.value)} aria-invalid={!!err.product} aria-describedby={describedBy(id('product'), false, err.product)} data-testid="select-product">
            <option value="">Not known yet</option>
            {choices.products.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </Field>
        <Field id={id('shift')} label="Shift" optional error={err.shift}>
          <select id={id('shift')} className={inputCls} value={f.shift} onChange={(e) => set('shift', e.target.value)} aria-invalid={!!err.shift} aria-describedby={describedBy(id('shift'), false, err.shift)} data-testid="select-shift">
            <option value="">Not known yet</option>
            {choices.shifts.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field id={id('quantityKg')} label="Quantity (kg)" optional hint="Positive decimal, as weighed." error={err.quantityKg}>
          <input id={id('quantityKg')} inputMode="decimal" autoComplete="off" className={`${inputCls} font-mono tabular-nums`} value={f.quantityKg} onChange={(e) => set('quantityKg', e.target.value)} aria-invalid={!!err.quantityKg} aria-describedby={describedBy(id('quantityKg'), true, err.quantityKg)} data-testid="input-quantity" />
        </Field>
        <Field id={id('productionLocal')} label="Produced at" optional hint={`Local time in ${choices.timezone}.`} error={err.productionLocal}>
          <input id={id('productionLocal')} type="datetime-local" step={1} className={`${inputCls} font-mono`} value={f.productionLocal} onChange={(e) => set('productionLocal', e.target.value)} aria-invalid={!!err.productionLocal} aria-describedby={describedBy(id('productionLocal'), true, err.productionLocal)} data-testid="input-production-local" />
        </Field>
        <Field id={id('expiryDate')} label="Expiry Date" optional="always" hint="Enter an authoritative date, or leave blank if not recorded. No date is calculated." error={err.expiryDate}>
          <input id={id('expiryDate')} type="date" className={`${inputCls} font-mono`} value={f.expiryDate} onChange={(e) => set('expiryDate', e.target.value)} aria-invalid={!!err.expiryDate} aria-describedby={describedBy(id('expiryDate'), true, err.expiryDate)} data-testid="input-expiry-date" />
        </Field>
      </div>

      {askDisambiguation && f.productionLocal ? (
        <fieldset className="rounded-md border-2 border-input p-4" aria-describedby={err.timeDisambiguation ? id('td-err') : undefined} data-testid="fieldset-disambiguation">
          <legend className="px-1 text-sm font-semibold">This clock time happened twice in {choices.timezone}. Which one?</legend>
          <div className="mt-2 flex flex-wrap gap-6">
            {(['earlier', 'later'] as const).map((o) => (
              <label key={o} className="flex min-h-11 items-center gap-2">
                <input type="radio" name={id('td')} value={o} checked={f.timeDisambiguation === o} onChange={() => { setF((p) => ({ ...p, timeDisambiguation: o })); setErrors((e) => ({ ...e, timeDisambiguation: undefined, productionLocal: undefined })); }} data-testid={`radio-time-${o}`} />
                {o === 'earlier' ? 'Earlier (before clocks went back)' : 'Later (after clocks went back)'}
              </label>
            ))}
          </div>
          {err.timeDisambiguation ? <p id={id('td-err')} className="mt-1 text-sm font-semibold text-destructive">{err.timeDisambiguation}</p> : null}
        </fieldset>
      ) : null}

      <RawMaterialUsageEditor rows={usage} onChange={changeUsage} errors={usageErrors} onClearError={clearUsageError} disabled={pending} />

      <div className="flex flex-wrap gap-3 border-t border-border pt-5">
        <Button type="submit" className="min-h-11" disabled={pending || noProducts} data-testid="button-save-complete">
          <CheckCircle2 aria-hidden="true" className="mr-2 h-4 w-4" /> {pending ? 'Saving...' : access.role === 'supervisor' ? 'Submit and approve' : 'Submit for review'}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={() => void submit('draft')} data-testid="button-save-draft">
          <Save aria-hidden="true" className="mr-2 h-4 w-4" /> Save as draft
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">Every new batch, including a draft, requires an identifier, line, at least one raw-material lot and consumed kg for each lot. Complete records also require product, shift, output quantity and production time. Batch Expiry Date is optional. Drafts are never approved. {access.role === 'supervisor' ? 'Your complete submissions are automatically approved.' : 'Complete submissions remain pending review.'}</p>
    </form>
  );
}
