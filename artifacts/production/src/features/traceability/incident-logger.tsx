import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ClipboardList, Search } from 'lucide-react';
import {
  createQualityIncident,
  getListQualityIncidentsQueryKey,
  listQualityIncidentTargets,
  listQualityIncidents,
  type AccessContext,
  type QualityIncident,
  type QualityIncidentInput,
  type TraceRoots,
} from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorPanel, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { errorMessage, errorStatus, retryPolicy } from '@/app/session';
import { notifyQualityIncidentsChanged, subscribeQualityIncidentsChanged } from './incident-changes';

type TargetType = QualityIncidentInput['targetType'];
type Issue = QualityIncidentInput['issue'];
type Action = QualityIncidentInput['action'];
type Status = QualityIncidentInput['status'];

export const TARGET_LABEL: Record<TargetType, string> = { raw_lot: 'Raw Material Lot', batch: 'Finished Product Batch' };
export const ISSUE_LABEL: Record<Issue, string> = {
  pest: 'Pest / Insect Infested',
  expired: 'Expired Date',
  packaging: 'Packaging Defect / Broken Seal',
  sensory: 'Sensory / Taste Defect',
  contamination: 'Foreign Contamination',
};
export const ACTION_LABEL: Record<Action, string> = {
  scrap: 'Scrap / Dispose (Total Loss)',
  rework: 'Rework / Repackage (Fixable)',
  recall: 'Under Recall (Pull from Market)',
};
export const STATUS_LABEL: Record<Status, string> = {
  compromised: 'Compromised (Red Source)',
  impacted: 'Impacted / Suspicious (Yellow)',
};

const GAZA_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Gaza', year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function gazaDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : GAZA_FMT.format(d);
}

function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const fieldCls = `block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base text-foreground disabled:opacity-60 ${focusRing}`;
const labelCls = 'text-xs font-semibold uppercase tracking-wider text-muted-foreground';

export function IncidentLogger({ access }: { access: AccessContext }) {
  const canWrite = access.active && access.role === 'admin';
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="space-y-5 rounded-md border border-card-border border-l-4 border-l-destructive bg-card p-5 sm:p-6" data-testid="section-incident-logger">
      <div>
        <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">Quality incidents</p>
        <h2 id={titleId} className="mt-1 text-xl font-semibold">Log a quality incident</h2>
        <p className="mt-1 text-sm text-muted-foreground">Marks a raw material lot or production batch and colors recorded downstream batches and finished lots. Logging does not execute a scrap, rework or recall.</p>
      </div>
      {canWrite ? <IncidentForm /> : (
        <p className="rounded-md border border-dashed border-card-border bg-muted/40 px-4 py-3 text-sm" data-testid="status-incident-readonly">
          Only active administrators can log incidents. You can review the incidents recorded within your traceability access below.
        </p>
      )}
      <IncidentHistory scopeKey={JSON.stringify([access.subject, access.version, access.role, access.lines])} />
    </section>
  );
}

type Targets = { kind: 'idle' } | { kind: 'loading' } | { kind: 'done'; data: TraceRoots } | { kind: 'error'; err: unknown };

function useTargets(type: TargetType | '', query: string, page: number, nonce: number) {
  const key = JSON.stringify([type, query, page, nonce]);
  const [result, setResult] = useState<{ key: string; value: Targets }>({ key, value: { kind: 'idle' } });
  useEffect(() => {
    const setState = (value: Targets) => setResult({ key, value });
    if (!type) { setState({ kind: 'idle' }); return; }
    const c = new AbortController();
    setState({ kind: 'loading' });
    const t = window.setTimeout(() => {
      listQualityIncidentTargets({ type, query: query.trim(), page }, { signal: c.signal }).then(
        (data) => { if (!c.signal.aborted) setState({ kind: 'done', data }); },
        (err) => { if (!c.signal.aborted) setState({ kind: 'error', err }); },
      );
    }, 250);
    return () => { window.clearTimeout(t); c.abort(); };
  }, [type, query, page, nonce, key]);
  // Never expose stale choices, even during the render before the new effect runs.
  return result.key === key ? result.value : { kind: type ? 'loading' : 'idle' } as Targets;
}

function IncidentForm() {
  const qc = useQueryClient();
  const [type, setType] = useState<TargetType | ''>('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [nonce, setNonce] = useState(0);
  const [target, setTarget] = useState<string | null>(null);
  const [targetsOpen, setTargetsOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!targetsOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) setTargetsOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [targetsOpen]);
  const [issue, setIssue] = useState<Issue | ''>('');
  const [action, setAction] = useState<Action | ''>('');
  const [status, setStatus] = useState<Status | ''>('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<unknown>(null);
  const [saved, setSaved] = useState<QualityIncident | null>(null);
  const inFlight = useRef(false);
  const pending = useRef<{ sig: string; requestId: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const ids = { type: useId(), q: useId(), issue: useId(), action: useId(), status: useId(), list: useId() };

  const targets = useTargets(type, query, page, nonce);
  const targetsErr = targets.kind === 'error' ? targets.err : null;
  const targetsDenied = useRefreshAccessOnDenied(targetsErr, targets.kind === 'error');
  const saveDenied = useRefreshAccessOnDenied(saveErr, saveErr !== null);

  const changeType = (t: TargetType | '') => { setType(t); setQuery(''); setPage(1); setTarget(null); setTargetsOpen(!!t); };
  const changeQuery = (q: string) => { setQuery(q); setTarget(null); setPage(1); setTargetsOpen(true); };

  const missing = {
    type: !type, target: !target, issue: !issue, action: !action, status: !status,
  };
  const invalid = Object.values(missing).some(Boolean);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setSaved(null);
    if (invalid || inFlight.current || !type || !target || !issue || !action || !status) return;
    const body = { targetType: type, targetId: target, issue, action, status };
    const sig = JSON.stringify(body);
    if (!pending.current || pending.current.sig !== sig) pending.current = { sig, requestId: newUuid() };
    const payload: QualityIncidentInput = { requestId: pending.current.requestId, ...body };
    inFlight.current = true;
    setSaving(true);
    setSaveErr(null);
    try {
      const res = await createQualityIncident(payload);
      pending.current = null;
      if (mounted.current) {
        setSaved(res);
        setTarget(null); setQuery(''); setPage(1); setIssue(''); setAction(''); setStatus(''); setTouched(false);
        setTargetsOpen(false);
      }
      void qc.invalidateQueries({ queryKey: getListQualityIncidentsQueryKey() });
      notifyQualityIncidentsChanged();
    } catch (err) {
      if (mounted.current) setSaveErr(err);
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  const shown = targets.kind === 'done' ? targets.data : undefined;
  const err = (k: keyof typeof missing, msg: string) => touched && missing[k] ? <p className="mt-1 text-sm font-semibold text-destructive" role="alert">{msg}</p> : null;
  const saveStatus = saveErr ? errorStatus(saveErr) : null;

  return (
    <form onSubmit={submit} noValidate aria-busy={saving} className="space-y-5" data-testid="form-incident">
      <div className="grid gap-4 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <div>
          <label htmlFor={ids.type} className={labelCls}>Target Type</label>
          <select id={ids.type} value={type} disabled={saving} onChange={(e) => changeType(e.target.value as TargetType | '')} className={`mt-1 ${fieldCls}`} data-testid="select-incident-type" aria-invalid={touched && missing.type}>
            <option value="">Choose a type</option>
            {(Object.keys(TARGET_LABEL) as TargetType[]).map(t => <option key={t} value={t}>{TARGET_LABEL[t]}</option>)}
          </select>
          {err('type', 'Choose a target type.')}
          {type === 'batch' ? <p className="mt-1 text-xs text-muted-foreground">Production batch IDs, not finished-lot IDs.</p> : null}
        </div>
        <div ref={pickerRef} className="min-w-0"
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTargetsOpen(false); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); searchRef.current?.focus(); setTargetsOpen(false); } }}>
          <label htmlFor={ids.q} className={labelCls}>Target ID</label>
          <div className="relative mt-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input ref={searchRef} id={ids.q} value={query} maxLength={200} disabled={!type || saving} autoComplete="off" spellCheck={false}
              onFocus={() => setTargetsOpen(true)} onClick={() => setTargetsOpen(true)}
              onChange={(e) => changeQuery(e.target.value)} aria-controls={targetsOpen ? ids.list : undefined} aria-expanded={targetsOpen}
              placeholder={type ? `Search ${TARGET_LABEL[type].toLowerCase()} IDs or names` : 'Choose a target type first'}
              className={`${fieldCls} pl-9 pr-16 font-mono`} data-testid="input-incident-target-search" />
            {query || target ? <button type="button" disabled={saving} aria-label="Clear target ID"
              onClick={() => { changeQuery(''); searchRef.current?.focus(); }}
              className={`absolute right-2 top-1/2 min-h-9 -translate-y-1/2 rounded-sm px-2 text-xs font-semibold text-primary hover:bg-muted disabled:opacity-60 ${focusRing}`}
              data-testid="button-incident-clear-target">Clear</button> : null}
          </div>
          {err('target', 'Choose a target record from the list.')}
          {targetsOpen && <div id={ids.list} className="mt-2" aria-live="polite" aria-busy={targets.kind === 'loading'}>
            {targets.kind === 'idle' ? null : targets.kind === 'error' ? (
              <ErrorPanel testId={targetsDenied ? 'status-incident-targets-forbidden' : 'status-incident-targets-error'} title={targetsDenied ? 'Access refused' : 'Could not load target records'} err={targetsDenied ? undefined : targets.err} onRetry={targetsDenied ? undefined : () => setNonce(n => n + 1)}>
                {targetsDenied ? <p>Your permissions are being refreshed.</p> : null}
              </ErrorPanel>
            ) : !shown ? (
              <div className="space-y-1.5" data-testid="status-incident-targets-loading"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
            ) : shown.items.length === 0 ? (
              <p className="rounded-md border border-dashed border-card-border px-3 py-3 text-sm text-muted-foreground" data-testid="status-incident-targets-empty">{query.trim() ? 'No accessible records match this search.' : 'No accessible records of this type.'}</p>
            ) : (
              <div className={`transition-opacity ${targets.kind === 'loading' ? 'opacity-50' : ''}`}>
                {shown.scopeNotice ? <p className="mb-1.5 text-xs text-muted-foreground">{shown.scopeNotice}</p> : null}
                <ul role="radiogroup" aria-label="Target records" className="max-h-56 divide-y divide-card-border overflow-y-auto rounded-md border border-card-border" data-testid="list-incident-targets">
                  {shown.items.map(o => {
                    const on = target === o.id;
                    return (
                      <li key={`${o.type}:${o.id}`}>
                        <button type="button" role="radio" aria-checked={on} disabled={saving || targets.kind !== 'done' || o.type !== type} onClick={() => { setTarget(o.id); setQuery(o.id); setPage(1); searchRef.current?.focus(); setTargetsOpen(false); }} data-testid={`option-incident-target-${o.id}`}
                          className={`flex w-full flex-wrap items-baseline gap-x-3 px-3 py-2 text-left text-sm transition-colors ${on ? 'bg-primary/10' : 'hover:bg-muted/60'} ${focusRing}`}>
                          <span aria-hidden="true" className={`h-3 w-3 shrink-0 rounded-full border-2 ${on ? 'border-primary bg-primary' : 'border-muted-foreground'}`} />
                          <span className="font-mono font-semibold">{o.id}</span>
                          {o.name ? <span>{o.name}</span> : null}
                          {o.detail ? <span className="text-xs text-muted-foreground">{o.detail}</span> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <Pager page={shown.page} hasMore={shown.hasMore} busy={targets.kind === 'loading' || saving} onPage={setPage} testId="incident-targets" />
              </div>
            )}
          </div>}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Choice id={ids.issue} label="Issue Type" value={issue} set={setIssue} options={ISSUE_LABEL} disabled={saving} testId="select-incident-issue" error={err('issue', 'Choose an issue type.')} />
        <Choice id={ids.action} label="Action / Decision" value={action} set={setAction} options={ACTION_LABEL} disabled={saving} testId="select-incident-action" error={err('action', 'Choose an action.')} />
        <Choice id={ids.status} label="Safety Status" value={status} set={setStatus} options={STATUS_LABEL} disabled={saving} testId="select-incident-status" error={err('status', 'Choose a safety status.')} />
      </div>
      {saveErr ? (
        <ErrorPanel testId={saveDenied ? 'status-incident-save-forbidden' : 'status-incident-save-error'} title={saveDenied ? 'You are not allowed to log incidents' : 'Could not confirm the incident save'} err={saveDenied ? undefined : saveErr}>
          <p>{saveDenied ? 'Your permissions are being refreshed.' : saveStatus === 400 || saveStatus === 404 || saveStatus === 422 ? 'Check the target and choices, then try again.' : 'Your entries are kept. Submitting again retries the same incident without creating a duplicate.'} Trace colors update only from a successful server response.</p>
          <p className="sr-only">{errorMessage(saveErr)}</p>
        </ErrorPanel>
      ) : null}
      {saved ? (
        <p role="status" className="rounded-md border-l-4 border-l-primary bg-primary/5 px-3 py-2 text-sm" data-testid="status-incident-saved">
          Logged {ISSUE_LABEL[saved.issue]} on <span className="font-mono font-semibold">{saved.targetId}</span> as {STATUS_LABEL[saved.status]}. History and open trace results are refreshing.
        </p>
      ) : null}
      <Button type="submit" disabled={saving} aria-disabled={invalid} className="min-h-11" data-testid="button-incident-submit">
        <ClipboardList aria-hidden="true" className="mr-2 h-4 w-4" />{saving ? 'Logging incident...' : 'Log Incident & Update Trace Tree'}
      </Button>
    </form>
  );
}

function Choice<T extends string>({ id, label, value, set, options, disabled, testId, error }: {
  id: string; label: string; value: T | ''; set: (v: T | '') => void; options: Record<T, string>; disabled: boolean; testId: string; error: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => set(e.target.value as T | '')} className={`mt-1 ${fieldCls}`} data-testid={testId} aria-invalid={!!error}>
        <option value="">Choose...</option>
        {(Object.keys(options) as T[]).map(k => <option key={k} value={k}>{options[k]}</option>)}
      </select>
      {error}
    </div>
  );
}

function Pager({ page, hasMore, busy, onPage, testId }: { page: number; hasMore: boolean; busy: boolean; onPage: (p: number) => void; testId: string }) {
  if (page <= 1 && !hasMore) return null;
  return (
    <div className="mt-2 flex items-center justify-end gap-2 text-sm" data-testid={`pager-${testId}`}>
      <Button type="button" size="sm" variant="outline" disabled={busy || page <= 1} onClick={() => onPage(page - 1)} data-testid={`button-${testId}-prev`}><ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" />Previous</Button>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">Page {page}</span>
      <Button type="button" size="sm" variant="outline" disabled={busy || !hasMore} onClick={() => onPage(page + 1)} data-testid={`button-${testId}-next`}>Next<ChevronRight aria-hidden="true" className="ml-1 h-4 w-4" /></Button>
    </div>
  );
}

function StatusChip({ s }: { s: Status }) {
  return (
    <span data-safety={s} className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${s === 'compromised' ? 'border-destructive bg-destructive text-destructive-foreground' : 'border-amber-600 bg-amber-300 text-amber-950'}`}>
      {s === 'compromised' ? 'Compromised' : 'Impacted / Suspicious'}
    </span>
  );
}

function IncidentHistory({ scopeKey }: { scopeKey: string }) {
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  useEffect(() => subscribeQualityIncidentsChanged(() => {
    setPage(1);
    void qc.invalidateQueries({ queryKey: getListQualityIncidentsQueryKey() });
  }), [qc]);
  const q = useQuery({
    queryKey: [...getListQualityIncidentsQueryKey({ page }), scopeKey],
    queryFn: ({ signal }) => listQualityIncidents({ page }, { signal }),
    retry: retryPolicy,
    placeholderData: (prev) => prev,
    staleTime: 0,
    refetchInterval: 30_000,
  });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  const data = denied ? undefined : q.data;
  return (
    <div className="space-y-2" data-testid="section-incident-history">
      <h3 className="text-sm font-semibold">Recorded incidents <span className="font-normal text-muted-foreground">· newest first · all incidents you can access · Asia/Gaza time</span></h3>
      {q.isError && !data ? (
        <ErrorPanel testId={denied ? 'status-incidents-forbidden' : 'status-incidents-error'} title={denied ? 'Access refused' : 'Could not load incidents'} err={denied ? undefined : q.error} onRetry={denied ? undefined : () => void q.refetch()}>
          {denied ? <p>Your permissions are being refreshed.</p> : null}
        </ErrorPanel>
      ) : !data ? (
        <div className="space-y-1.5" data-testid="status-incidents-loading"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
      ) : data.items.length === 0 && page === 1 ? (
        <p className="rounded-md border border-dashed border-card-border px-3 py-4 text-sm text-muted-foreground" data-testid="status-incidents-empty">No incidents are available within your scope. Trace safety may still reflect recorded upstream incidents.</p>
      ) : (
        <>
          <div className={`overflow-x-auto rounded-md border border-card-border transition-opacity ${q.isFetching ? 'opacity-70' : ''}`}>
            <table className="w-full min-w-[40rem] text-left text-sm" data-testid="table-incidents">
              <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>{['Target ID', 'Issue Type', 'Action Taken', 'Date', 'Status'].map(h => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {data.items.map(i => (
                  <tr key={i.id} data-testid={`row-incident-${i.id}`}>
                    <th scope="row" className="px-3 py-2 font-mono font-semibold">{i.targetId}<span className="block font-sans text-xs font-normal text-muted-foreground">{TARGET_LABEL[i.targetType] ?? i.targetType}</span></th>
                    <td className="px-3 py-2">{ISSUE_LABEL[i.issue] ?? i.issue}</td>
                    <td className="px-3 py-2">{ACTION_LABEL[i.action] ?? i.action}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums"><time dateTime={i.recordedAt}>{gazaDate(i.recordedAt)}</time></td>
                    <td className="px-3 py-2"><StatusChip s={i.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} hasMore={data.hasMore} busy={q.isFetching} onPage={setPage} testId="incidents" />
        </>
      )}
      {q.isError && data ? <p role="alert" className="text-sm font-semibold text-destructive">Could not refresh incidents. Showing the last loaded page. <button type="button" onClick={() => void q.refetch()} className={`rounded-sm underline underline-offset-4 ${focusRing}`}>Retry</button></p> : null}
    </div>
  );
}
