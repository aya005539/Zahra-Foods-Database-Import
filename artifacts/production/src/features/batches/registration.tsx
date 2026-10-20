import type { ProductionBatchRegistrationState } from '@workspace/api-client-react';

export const STATE_LABEL: Record<ProductionBatchRegistrationState, string> = {
  legacy_unknown: 'Legacy, state unknown',
  draft: 'Incomplete draft, not approved',
  complete_unapproved: 'Pending review',
  approved: 'Approved',
  returned: 'Returned for correction',
};

export function RegistrationBadge({ state }: { state: ProductionBatchRegistrationState }) {
  const cls =
    state === 'draft'
      ? 'border-dashed border-foreground/50 text-foreground'
      : state === 'complete_unapproved'
        ? 'border-primary text-primary'
        : 'border-input text-muted-foreground';
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-sm border-2 px-2 py-0.5 font-mono text-xs uppercase tracking-[0.08em] ${cls}`} data-testid={`badge-state-${state}`}>
      {STATE_LABEL[state]}
    </span>
  );
}

/** Format an absolute instant explicitly in the given zone (defaults to Asia/Gaza). */
export function formatInstant(iso: string | null, tz: string | null = 'Asia/Gaza') {
  if (!iso) return 'Not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const zone = tz || 'Asia/Gaza';
  const s = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'short',
  }).format(d);
  return `${s} (${zone})`;
}

export function Instant({ iso, tz }: { iso: string | null; tz: string | null }) {
  if (!iso) return <span className="italic text-muted-foreground">Not recorded</span>;
  return <span className="font-mono tabular-nums">{formatInstant(iso, tz)}</span>;
}
