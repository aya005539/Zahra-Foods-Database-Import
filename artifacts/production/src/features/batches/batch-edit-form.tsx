import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { useUpdateProductionBatch, getGetProductionBatchQueryKey, getListProductionBatchesQueryKey,
  type ProductionBatch, type AccessContext, type BatchEditInput } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/app/session';
import { focusRing } from './batch-shared';

export function BatchEditForm({ batch, access, onClose }: { batch: ProductionBatch; access: AccessContext; onClose: () => void }) {
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const save = useUpdateProductionBatch();
  const [values, setValues] = useState({
    batchId: batch.batchId, lineId: batch.lineId === null ? '' : String(batch.lineId),
    product: batch.product ?? '', shift: batch.shift ?? '', quantityKg: batch.quantityKg ?? '',
    productionLocal: batch.producedAt ?? '', expiryDate: batch.expiryDate ?? '',
    ingredientLotId: batch.ingredientLotId ?? '', notes: batch.notes ?? '', reason: '',
    mode: batch.registrationState === 'draft' ? 'draft' : 'complete',
    timeDisambiguation: '',
  });
  const [errors, setErrors] = useState<Record<string,string>>({});
  const change = (key: keyof typeof values, value: string) => {
    setValues(v => ({ ...v, [key]: value }));
    setErrors(e => ({ ...e, [key]: '' }));
  };
  const cls = `block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base aria-[invalid=true]:border-destructive ${focusRing}`;
  const props = (key: keyof typeof values) => ({
    id: `edit-${key}`, value: values[key], className: cls, disabled: save.isPending,
    'aria-invalid': !!errors[key], 'aria-describedby': errors[key] ? `edit-${key}-error` : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => change(key, e.target.value),
  });
  const field = (key: keyof typeof values, label: string, input: React.ReactNode) => <div key={key}>
    <label htmlFor={`edit-${key}`} className="mb-1 block text-sm font-semibold">{label}</label>{input}
    {errors[key] && <p id={`edit-${key}-error`} className="mt-1 text-sm text-destructive">{errors[key]}</p>}
  </div>;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (save.isPending) return;
    if (!values.reason.trim()) { setErrors({ reason: 'Enter a reason for this correction.' }); return; }
    const body: BatchEditInput = {
      version: batch.editVersion!, reason: values.reason, batchId: values.batchId,
      lineId: values.lineId === '' ? null : Number(values.lineId),
      product: values.product || null, shift: values.shift || null, quantityKg: values.quantityKg || null,
      productionLocal: values.productionLocal || null, expiryDate: values.expiryDate || null,
      ingredientLotId: values.ingredientLotId || null, notes: values.notes || null,
      ...(batch.registrationState !== 'legacy_unknown' ? { mode: values.mode as 'draft' | 'complete' } : {}),
      ...(values.timeDisambiguation ? { timeDisambiguation: values.timeDisambiguation as 'earlier' | 'later' } : {}),
    };
    try {
      const updated = await save.mutateAsync({ batchId: encodeURIComponent(batch.batchId), data: body });
      qc.removeQueries({ queryKey: getGetProductionBatchQueryKey(encodeURIComponent(batch.batchId)), exact: true });
      qc.setQueryData(getGetProductionBatchQueryKey(encodeURIComponent(updated.batchId)), updated);
      void qc.invalidateQueries({ queryKey: getListProductionBatchesQueryKey() });
      onClose();
      navigate(`/production/batches/${encodeURIComponent(updated.batchId)}/view`);
    } catch (err) {
      const data = err && typeof err === 'object' && 'data' in err ? err.data as {fieldErrors?: Record<string,string>} : null;
      setErrors({ ...data?.fieldErrors, form: data?.fieldErrors?.form ?? errorMessage(err) });
    }
  }
  return <form onSubmit={submit} className="space-y-5 rounded-md border bg-card p-5" aria-busy={save.isPending} data-testid="form-edit-batch">
    <h2 className="text-xl font-semibold">Edit batch</h2>
    <p className="text-sm text-muted-foreground">Changes are audited with your reason. Original entry time is preserved. Production time {batch.registrationState === 'legacy_unknown' ? 'remains timezone-unknown wall-clock text' : `uses ${batch.timezone}`}. Approval status is not granted by editing.</p>
    {errors.form && <p role="alert" className="text-destructive">{errors.form}</p>}
    <div className="grid gap-5 sm:grid-cols-2">
      {field('batchId', 'Batch number', <input {...props('batchId')} maxLength={200} required />)}
      {field('lineId', 'Production line', <select {...props('lineId')}>
        <option value="">Not recorded</option>{access.lines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>)}
      {field('product', 'Product', <input {...props('product')} />)}
      {field('shift', 'Shift', <select {...props('shift')}>
        <option value="">Not recorded</option>
        {batch.shift && !['Morning Shift','Evening Shift'].includes(batch.shift) && <option>{batch.shift}</option>}
        <option>Morning Shift</option><option>Evening Shift</option>
      </select>)}
      {field('quantityKg', 'Quantity (kg)', <input {...props('quantityKg')} inputMode="decimal" />)}
      {field('productionLocal', 'Produced at (YYYY-MM-DD HH:mm:ss)', <input {...props('productionLocal')} placeholder="2026-10-20 09:00:00" />)}
      {field('expiryDate', 'Expiry Date (optional)', <input {...props('expiryDate')} type="date" />)}
      {field('ingredientLotId', 'Ingredient lot reference (legacy)', <input {...props('ingredientLotId')} />)}
      {batch.registrationState !== 'legacy_unknown' && field('mode', 'Registration state', <select {...props('mode')}>
        <option value="draft">Draft, not approved</option><option value="complete">Complete, not approved</option>
      </select>)}
      {errors.productionLocal?.match(/twice|earlier|later/) && field('timeDisambiguation', 'Repeated clock time', <select {...props('timeDisambiguation')}>
        <option value="">Choose occurrence</option><option value="earlier">Earlier</option><option value="later">Later</option>
      </select>)}
    </div>
    {field('notes', 'Notes', <textarea {...props('notes')} rows={3} maxLength={10000} />)}
    {field('reason', 'Reason for change (required)', <textarea {...props('reason')} rows={2} maxLength={1000} required />)}
    <div className="flex gap-3">
      <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save changes'}</Button>
      <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>Cancel</Button>
    </div>
  </form>;
}
