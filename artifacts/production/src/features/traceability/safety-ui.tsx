import type { TraceSafety } from '@/lib/api';
import { SAFETY_LABEL, UNKNOWN_SAFETY, safetyBasis } from './safety-model';

const TONE = {
  compromised: { chip: 'border-destructive bg-destructive text-destructive-foreground', dot: 'bg-destructive-foreground', card: 'bg-destructive/10' },
  impacted: { chip: 'border-amber-600 bg-amber-300 text-amber-950', dot: 'bg-amber-950', card: 'bg-amber-100/70 dark:bg-amber-950/40' },
  unknown: { chip: 'border-border bg-muted text-muted-foreground', dot: 'border border-muted-foreground', card: '' },
} as const;

export const safetyCardTint = (s?: TraceSafety) => TONE[(s ?? UNKNOWN_SAFETY).status].card;

export function SafetyBadge({ safety, testId, detail }: { safety?: TraceSafety; testId?: string; detail?: boolean }) {
  const s = safety ?? UNKNOWN_SAFETY;
  const t = TONE[s.status];
  const scope = s.status === 'unknown' ? '' : s.direct ? 'Direct' : s.downstream ? 'Downstream' : '';
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span title={safetyBasis(s)} data-testid={testId} data-safety={s.status}
        className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${t.chip}`}>
        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${t.dot}`} />
        {SAFETY_LABEL[s.status]}{scope ? <span className="font-normal normal-case"> · {scope}</span> : null}
      </span>
      {detail ? <span className="block w-full text-xs text-muted-foreground">{safetyBasis(s)}</span> : null}
    </span>
  );
}
