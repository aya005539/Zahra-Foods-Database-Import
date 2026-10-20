import { useEffect, useId, useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { getLookupRegistrationLotsQueryKey, useLookupRegistrationLots, type RawMaterialUsageInput, type RegistrationLot } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { retryPolicy } from '@/app/session';
import { focusRing } from './batch-shared';

export const MAX_USAGE_ROWS = 100;
export const CONSUMED_RE = /^(?!0+(?:\.0+)?$)[0-9]{1,9}(?:\.[0-9]{1,3})?$/;

export interface UsageRow {
  key: string;
  lotId: string;
  ingredientName: string | null;
  details?: RegistrationLot;
  consumedKg: string;
}
export interface UsageRowError {
  lotId?: string;
  consumedKg?: string;
}
export interface UsageErrors {
  list?: string;
  rows: Record<number, UsageRowError>;
}
export const EMPTY_USAGE_ERRORS: UsageErrors = { rows: {} };

export function newUsageRow(): UsageRow {
  return { key: crypto.randomUUID(), lotId: '', ingredientName: null, consumedKg: '' };
}

export function hasUsageErrors(e: UsageErrors) {
  return !!e.list || Object.values(e.rows).some((r) => r.lotId || r.consumedKg);
}

export function validateUsage(rows: UsageRow[]): UsageErrors {
  const out: UsageErrors = { rows: {} };
  if (!rows.length) out.list = 'Add at least one raw-material lot and its consumed quantity.';
  if (rows.length > MAX_USAGE_ROWS) out.list = `Record at most ${MAX_USAGE_ROWS} lots.`;
  const seen = new Map<string, number>();
  rows.forEach((r, i) => {
    const e: UsageRowError = {};
    const q = r.consumedKg.trim();
    if (!r.lotId) e.lotId = q ? 'Choose the lot this quantity was consumed from.' : 'Choose a lot, or remove this row.';
    else if (seen.has(r.lotId)) e.lotId = `Lot already listed in row ${(seen.get(r.lotId) ?? 0) + 1}. Each lot can be listed once.`;
    else seen.set(r.lotId, i);
    if (!q || !CONSUMED_RE.test(q)) e.consumedKg = 'Enter consumed kg: a positive decimal up to 999999999.999 with at most 3 decimals.';
    if (e.lotId || e.consumedKg) out.rows[i] = e;
  });
  return out;
}

export function usagePayload(rows: UsageRow[]): RawMaterialUsageInput[] {
  return rows.map((r) => ({ lotId: r.lotId, consumedKg: r.consumedKg.trim() }));
}

/** Map server fieldErrors keys (rawMaterialUsage, rawMaterialUsage.N.lotId/.consumedKg). Returns null if the key is unrelated. */
export function applyUsageFieldError(acc: UsageErrors, key: string, msg: string): boolean {
  if (key === 'rawMaterialUsage') { acc.list = acc.list ? `${acc.list} ${msg}` : msg; return true; }
  const m = /^rawMaterialUsage\.(\d+)(?:\.(lotId|consumedKg))?$/.exec(key);
  if (!m) return false;
  const i = Number(m[1]);
  const field = (m[2] ?? 'lotId') as keyof UsageRowError;
  acc.rows[i] = { ...acc.rows[i], [field]: msg };
  return true;
}

const inputCls = `block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base text-foreground aria-[invalid=true]:border-destructive disabled:opacity-60 ${focusRing}`;

export function RawMaterialUsageEditor({ rows, onChange, errors, onClearError, disabled }: {
  rows: UsageRow[];
  onChange: (rows: UsageRow[]) => void;
  errors: UsageErrors;
  onClearError: (index: number, field?: keyof UsageRowError) => void;
  disabled: boolean;
}) {
  const uid = useId();
  const update = (i: number, patch: Partial<UsageRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onChange(rows.filter((_, j) => j !== i));
  const add = () => {
    if (rows.length >= MAX_USAGE_ROWS) return;
    const next = [...rows, newUsageRow()];
    onChange(next);
    requestAnimationFrame(() => document.getElementById(`${uid}-${next[next.length - 1].key}-search`)?.focus());
  };

  return (
    <fieldset className="space-y-4 rounded-md border-2 border-input p-4" aria-describedby={`${uid}-hint${errors.list ? ` ${uid}-err` : ''}`} data-testid="fieldset-raw-material-usage">
      <legend className="px-1 text-sm font-semibold">
        Raw material lots used <span className="ml-1 font-normal text-muted-foreground">(required)</span>
      </legend>
      <p id={`${uid}-hint`} className="text-sm text-muted-foreground">
        Choose at least one existing lot and enter consumed kg for every selected lot, including when saving a draft. Browse the list or filter by lot ID or ingredient. Recording usage does not reserve, deduct or check inventory.
      </p>
      {errors.list ? <p id={`${uid}-err`} className="text-sm font-semibold text-destructive" data-testid="error-raw-material-usage">{errors.list}</p> : null}

      {rows.length ? (
        <ol className="space-y-3" aria-label="Lots used">
          {rows.map((r, i) => (
            <UsageRowEditor
              key={r.key}
              base={`${uid}-${r.key}`}
              index={i}
              row={r}
              error={errors.rows[i]}
              disabled={disabled}
              onSelect={(lot) => { update(i, { lotId: lot.lotId, ingredientName: lot.ingredientName, details: lot }); onClearError(i, 'lotId'); }}
              onClearLot={() => update(i, { lotId: '', ingredientName: null, details: undefined })}
              onQty={(v) => { update(i, { consumedKg: v }); onClearError(i, 'consumedKg'); }}
              onRemove={() => { remove(i); onClearError(i); }}
            />
          ))}
        </ol>
      ) : (
        <p className="rounded-md border-2 border-dashed border-input px-3 py-3 text-sm text-muted-foreground" data-testid="text-usage-none">Add at least one lot to save this batch.</p>
      )}

      <Button type="button" variant="outline" className="min-h-11" onClick={add} disabled={disabled || rows.length >= MAX_USAGE_ROWS} data-testid="button-add-usage">
        <Plus aria-hidden="true" className="mr-2 h-4 w-4" /> Add a lot
      </Button>
      {rows.length >= MAX_USAGE_ROWS ? <p className="text-sm text-muted-foreground">Maximum of {MAX_USAGE_ROWS} lots reached.</p> : null}
    </fieldset>
  );
}

function UsageRowEditor({ base, index, row, error, disabled, onSelect, onClearLot, onQty, onRemove }: {
  base: string; index: number; row: UsageRow; error?: UsageRowError; disabled: boolean;
  onSelect: (lot: RegistrationLot) => void; onClearLot: () => void; onQty: (v: string) => void; onRemove: () => void;
}) {
  const n = index + 1;
  const qtyId = `${base}-qty`;
  return (
    <li className="rounded-md border border-border bg-background p-3" data-testid={`row-usage-${index}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">Lot {n}</p>
        <Button type="button" variant="ghost" className="min-h-11" onClick={onRemove} disabled={disabled} aria-label={`Remove lot row ${n}`} data-testid={`button-remove-usage-${index}`}>
          <Trash2 aria-hidden="true" className="mr-1 h-4 w-4" /> Remove
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <div>
          {row.lotId ? (
            <div>
              <p className="mb-1 block text-sm font-semibold">Lot</p>
              <div className="flex min-h-11 items-center justify-between gap-2 rounded-md border-2 border-input px-3" data-testid={`text-usage-lot-${index}`}>
                <span className="min-w-0 break-words"><span className="font-mono font-semibold">{row.lotId}</span>{' '}<span className="text-muted-foreground">{row.ingredientName ?? 'Ingredient not recorded'}</span></span>
                <Button type="button" variant="ghost" size="sm" className="min-h-9" onClick={onClearLot} disabled={disabled} aria-label={`Change lot for row ${n}`} data-testid={`button-change-usage-lot-${index}`}>
                  <X aria-hidden="true" className="mr-1 h-4 w-4" /> Change
                </Button>
              </div>
              {row.details && (
                <dl className="mt-3 grid gap-3 rounded-md bg-muted p-3 text-sm sm:grid-cols-2" data-testid={`usage-lot-details-${index}`}>
                  {([
                    ['Ingredient', row.details.ingredientName],
                    ['Supplier', row.details.supplier],
                    ['Received date', row.details.receivedDate],
                    ['Expiry date', row.details.expiryDate],
                  ] as const).map(([label, value]) => (
                    <div key={label}>
                      <dt className="font-semibold text-muted-foreground">{label}</dt>
                      <dd className="break-words">{value?.trim() || 'Not recorded'}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {error?.lotId ? <p className="mt-1 text-sm font-semibold text-destructive" data-testid={`error-usage-lot-${index}`}>{error.lotId}</p> : null}
            </div>
          ) : (
            <LotPicker base={base} index={index} error={error?.lotId} disabled={disabled} onSelect={onSelect} />
          )}
        </div>
        <div>
          <label htmlFor={qtyId} className="mb-1 block text-sm font-semibold">Consumed (kg) <span className="font-normal text-muted-foreground">(required)</span></label>
          <input id={qtyId} required inputMode="decimal" autoComplete="off" disabled={disabled} className={`${inputCls} font-mono tabular-nums`} value={row.consumedKg} onChange={(e) => onQty(e.target.value)} placeholder="e.g. 12.500" aria-invalid={!!error?.consumedKg} aria-describedby={error?.consumedKg ? `${qtyId}-err` : undefined} data-testid={`input-usage-qty-${index}`} />
          {error?.consumedKg ? <p id={`${qtyId}-err`} className="mt-1 text-sm font-semibold text-destructive" data-testid={`error-usage-qty-${index}`}>{error.consumedKg}</p> : null}
        </div>
      </div>
    </li>
  );
}

function LotPicker({ base, index, error, disabled, onSelect }: { base: string; index: number; error?: string; disabled: boolean; onSelect: (lot: RegistrationLot) => void }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => { setQuery(text.trim().slice(0, 200)); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [text]);
  const params = { query, page };
  const lots = useLookupRegistrationLots(params, { query: { queryKey: getLookupRegistrationLotsQueryKey(params), enabled: !disabled, retry: retryPolicy, staleTime: 30_000 } });
  const searchId = `${base}-search`;
  const resultsId = `${base}-results`;

  return (
    <div>
      <label htmlFor={searchId} className="mb-1 block text-sm font-semibold">Choose a lot from the list</label>
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input id={searchId} type="search" maxLength={200} autoComplete="off" disabled={disabled} className={`${inputCls} pl-9`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Lot ID or ingredient" aria-invalid={!!error} aria-controls={resultsId} aria-describedby={error ? `${searchId}-err` : undefined} data-testid={`input-usage-search-${index}`} />
      </div>
      {error ? <p id={`${searchId}-err`} className="mt-1 text-sm font-semibold text-destructive" data-testid={`error-usage-lot-${index}`}>{error}</p> : null}
      <div id={resultsId} aria-live="polite" className="mt-2">
        {lots.isError ? (
          <p className="text-sm text-destructive">
            Could not load lots.{' '}
            <button type="button" className={`font-semibold underline ${focusRing}`} onClick={() => void lots.refetch()} data-testid={`button-usage-retry-${index}`}>Retry</button>
          </p>
        ) : !lots.data ? (
          <p className="text-sm text-muted-foreground">Loading lots...</p>
        ) : lots.data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid={`text-usage-no-results-${index}`}>No existing lot matches. Only lots already on record can be chosen.</p>
        ) : (
          <>
            <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-md border border-border" aria-label={`Matching lots, page ${lots.data.page}`}>
              {lots.data.items.map((l) => (
                <li key={l.lotId}>
                  <button type="button" disabled={disabled || lots.isFetching || query !== text.trim()} className={`flex min-h-11 w-full flex-wrap items-center gap-3 break-words px-3 py-2 text-left hover:bg-muted disabled:opacity-60 ${focusRing}`} onClick={() => onSelect(l)} data-testid={`button-usage-pick-${index}-${l.lotId}`}>
                    <span className="font-mono font-semibold">{l.lotId}</span>
                    <span className="text-sm text-muted-foreground">{l.ingredientName ?? 'Ingredient not recorded'}</span>
                    <span className="text-xs text-muted-foreground">Expiry: {l.expiryDate ?? 'Not recorded'}</span>
                  </button>
                </li>
              ))}
            </ul>
            {(page > 1 || lots.data.hasMore) ? (
              <div className="mt-2 flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="min-h-9" disabled={disabled || page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} data-testid={`button-usage-prev-${index}`}>Previous</Button>
                <span className="text-sm text-muted-foreground">Page {page}</span>
                <Button type="button" variant="outline" size="sm" className="min-h-9" disabled={disabled || !lots.data.hasMore} onClick={() => setPage((p) => p + 1)} data-testid={`button-usage-next-${index}`}>Next</Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
