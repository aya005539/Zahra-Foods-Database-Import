import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useReviewProductionBatch, type ProductionBatch, type AccessContext } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/app/session';

export function BatchReviewControls({batch, access}: {batch: ProductionBatch; access: AccessContext}) {
  const mutation = useReviewProductionBatch();
  const qc = useQueryClient();
  const [reason,setReason] = useState('');
  const [error,setError] = useState('');
  if (!access.canApprove || batch.registrationState !== 'complete_unapproved') return null;
  const self = access.role === 'supervisor' && batch.isCreator;
  async function decide(decision: 'approve' | 'return') {
    if (decision === 'return' && !reason.trim()) { setError('Enter a correction reason.'); return; }
    setError('');
    try {
      await mutation.mutateAsync({batchId:encodeURIComponent(batch.batchId),data:{version:batch.editVersion!,decision,...(reason.trim() ? {reason:reason.trim()} : {})}});
      setReason('');
      await qc.invalidateQueries();
    } catch (e) { setError(errorMessage(e)); }
  }
  return <section className="space-y-3 border-b p-5" aria-label="Review batch">
    <h3 className="font-semibold">Pending review</h3>
    {self && <p>You cannot manually approve a batch you created.</p>}
    <label className="block">Correction reason (required to return)
      <textarea className="mt-1 block w-full rounded border p-2" value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)} disabled={mutation.isPending}/>
    </label>
    {error && <p role="alert">{error}</p>}
    <div className="flex gap-3">
      {!self && <Button disabled={mutation.isPending} onClick={()=>void decide('approve')}>Approve batch</Button>}
      <Button variant="outline" disabled={mutation.isPending} onClick={()=>void decide('return')}>Return for correction</Button>
    </div>
  </section>;
}
