import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { RotateCw, Save } from 'lucide-react';
import type { Order, OrderInput } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage, errorStatus } from '@/app/session';
import { ErrorPanel, focusRing } from '@/features/batches/batch-shared';
import { validateOrder, toOrderInput, type OrderFormErrors, type OrderFormValues } from './order-shared';

interface FieldDef {
  key: keyof OrderFormValues;
  label: string;
  required?: boolean;
  hint?: string;
  multiline?: boolean;
  mono?: boolean;
  inputMode?: 'decimal' | 'text';
  placeholder?: string;
}

const FIELDS: FieldDef[] = [
  { key: 'customerName', label: 'Customer name', required: true },
  { key: 'channel', label: 'Channel', required: true, hint: 'How the customer order arrived. Choose a suggestion below or type any other channel.' },
  { key: 'requestedProduct', label: 'Requested product', required: true },
  { key: 'requestedQtyKg', label: 'Requested quantity (kg)', required: true, mono: true, inputMode: 'decimal', placeholder: '125.500', hint: 'Exact decimal, up to 3 decimal places. Not rounded.' },
  { key: 'orderReceivedAt', label: 'Actual order received at', required: true, mono: true, placeholder: 'YYYY-MM-DDTHH:mm:ss', hint: 'Enter when the customer order actually arrived, not when you enter it here. Use wall-clock time with seconds; no timezone is applied.' },
  { key: 'takenBy', label: 'Taken by', hint: 'Optional. Who received the customer order. This may differ from the signed-in person recorded automatically as Created by.' },
  { key: 'messageText', label: 'Original message', multiline: true, hint: 'Optional. Paste the customer’s WhatsApp message, including multiple lines, or type notes from a phone order. Nothing is imported automatically.' },
];

export function OrderForm({
  initial,
  submitLabel,
  cancelHref,
  onSave,
  onReloadLatest,
}: {
  initial: OrderFormValues;
  submitLabel: string;
  cancelHref: string;
  onSave: (input: OrderInput) => Promise<Order>;
  /** Present only for edits; returns fresh server values to load into the form. */
  onReloadLatest?: () => Promise<OrderFormValues | null>;
}) {
  const [values, setValues] = useState<OrderFormValues>(initial);
  const [errors, setErrors] = useState<OrderFormErrors>({});
  const [saveError, setSaveError] = useState<unknown>(null);
  const [reloadError, setReloadError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const inFlight = useRef(false);
  const refs = useRef<Partial<Record<keyof OrderFormValues, HTMLInputElement | HTMLTextAreaElement | null>>>({});

  const status = saveError ? errorStatus(saveError) : null;
  const conflict = status === 409 || status === 412;

  function update(k: keyof OrderFormValues, v: string) {
    setValues((p) => ({ ...p, [k]: v }));
    if (errors[k]) setErrors((p) => ({ ...p, [k]: undefined }));
  }

  function blur(k: keyof OrderFormValues) {
    const m = validateOrder(values)[k];
    setErrors((p) => ({ ...p, [k]: m }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current || reloading) return;
    const errs = validateOrder(values);
    setErrors(errs);
    const first = FIELDS.find((f) => errs[f.key]);
    if (first) {
      refs.current[first.key]?.focus();
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(toOrderInput(values));
    } catch (err) {
      setSaveError(err ?? new Error('Save failed'));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function reload() {
    if (!onReloadLatest) return;
    setReloading(true);
    setReloadError(null);
    try {
      const fresh = await onReloadLatest();
      if (fresh) {
        setValues(fresh);
        setErrors({});
        setSaveError(null);
      }
    } catch (err) {
      // Keep the conflict (and its retry button) separate from a failed read.
      setReloadError(err);
    } finally {
      setReloading(false);
    }
  }

  const errorCount = Object.values(errors).filter(Boolean).length;

  return (
    <form noValidate onSubmit={submit} className="space-y-6" data-testid="form-order" aria-busy={saving}>
      {errorCount > 0 ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-card px-4 py-3 text-base font-medium text-destructive" data-testid="status-form-invalid">
          {errorCount === 1 ? '1 field needs attention.' : `${errorCount} fields need attention.`} Nothing has been saved.
        </p>
      ) : null}

      {saveError ? (
        conflict ? (
          <ErrorPanel testId="status-order-conflict" title="This order was changed by someone else">
            <p>Your changes were not saved and are still in the form. Reloading will replace the form with the latest saved version; copy anything you need first.</p>
            {onReloadLatest ? (
              <Button type="button" variant="outline" onClick={() => void reload()} disabled={reloading} className="min-h-11" data-testid="button-reload-latest">
                <RotateCw aria-hidden="true" className="mr-2 h-4 w-4" />
                {reloading ? 'Reloading...' : 'Reload latest version'}
              </Button>
            ) : null}
          </ErrorPanel>
        ) : (
          <ErrorPanel testId="status-save-error" title="Order not saved" err={saveError}>
            <p>Your entries are still in the form. {status === 401 || status === 403 ? 'Your permissions may have changed.' : 'Check the details and save again.'}</p>
          </ErrorPanel>
        )
      ) : null}

      {reloadError ? (
        <ErrorPanel testId="status-order-reload-error" title="Could not reload the latest version" err={reloadError}>
          <p>Your draft and its original version have not changed. Try Reload latest version again when the connection recovers.</p>
        </ErrorPanel>
      ) : null}

      <fieldset disabled={saving || reloading} className="rounded-md border border-card-border bg-card">
        <legend className="sr-only">Order details</legend>
        <div className="divide-y divide-border">
          {FIELDS.map((f) => {
            const id = `order-${f.key}`;
            const err = errors[f.key];
            const describedBy = [f.hint ? `${id}-hint` : null, err ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;
            const common = {
              id,
              name: f.key,
              value: values[f.key],
              'aria-invalid': err ? true : undefined,
              'aria-required': f.required || undefined,
              'aria-describedby': describedBy,
              'data-testid': `input-${f.key}`,
              onBlur: () => blur(f.key),
              placeholder: f.placeholder,
              className: `min-h-11 text-base ${f.mono ? 'font-mono' : ''} ${err ? 'border-destructive' : ''}`,
            };
            return (
              <div key={f.key} className="grid gap-2 px-5 py-4 sm:grid-cols-[14rem_1fr] sm:gap-6 sm:px-6">
                <Label htmlFor={id} className="pt-2 text-sm font-semibold">
                  {f.label}
                  {f.required ? <span className="ml-1 text-destructive" aria-hidden="true">*</span> : <span className="ml-1 font-normal text-muted-foreground">(optional)</span>}
                </Label>
                <div className="min-w-0 space-y-1.5">
                  {f.multiline ? (
                    <Textarea {...common} rows={5} ref={(el) => { refs.current[f.key] = el; }} onChange={(e) => update(f.key, e.target.value)} />
                  ) : (
                    <Input {...common} type="text" inputMode={f.inputMode} autoComplete="off" spellCheck={f.mono ? false : undefined} ref={(el) => { refs.current[f.key] = el; }} onChange={(e) => update(f.key, e.target.value)} />
                  )}
                  {f.hint ? <p id={`${id}-hint`} className="text-sm text-muted-foreground">{f.hint}</p> : null}
                  {f.key === 'channel' ? (
                    <div role="group" aria-label="Channel suggestions" className="flex flex-wrap gap-2">
                      {['WhatsApp', 'Phone'].map((channel) => (
                        <Button key={channel} type="button" variant="outline" className="min-h-11"
                          onClick={() => { update('channel', channel); refs.current.channel?.focus(); }}>
                          {channel}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                  {err ? <p id={`${id}-error`} className="text-sm font-medium text-destructive" data-testid={`error-${f.key}`}>{err}</p> : null}
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
        <Link href={cancelHref} className={`inline-flex min-h-11 items-center justify-center rounded-md border border-border px-4 font-medium hover:bg-muted ${focusRing}`} data-testid="link-cancel">
          Cancel
        </Link>
        <Button type="submit" disabled={saving || reloading} className="min-h-11" data-testid="button-save-order">
          <Save aria-hidden="true" className="mr-2 h-4 w-4" />
          {saving ? 'Saving...' : submitLabel}
        </Button>
      </div>
      <p className="sr-only" role="status" aria-live="polite">{saving ? 'Saving order' : ''}</p>
      {saveError && !conflict ? <span className="sr-only">{errorMessage(saveError)}</span> : null}
    </form>
  );
}
