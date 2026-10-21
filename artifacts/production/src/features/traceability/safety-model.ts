import type { TraceSafety } from '@/lib/api';

export type SafetyStatus = TraceSafety['status'];
export const UNKNOWN_SAFETY: TraceSafety = { status: 'unknown', direct: false, downstream: false };

const RANK: Record<SafetyStatus, number> = { unknown: 0, impacted: 1, compromised: 2 };
const VALID = new Set<string>(['unknown', 'impacted', 'compromised']);

/** Server-supplied safety; missing (legacy) or unrecognised values are Unknown, never safe. */
export function safetyOf(rec: { safety?: TraceSafety | null } | null | undefined): TraceSafety {
  const s = rec?.safety;
  if (!s || !VALID.has(s.status)) return UNKNOWN_SAFETY;
  return { status: s.status, direct: !!s.direct, downstream: !!s.downstream };
}

/** Combines copies of the same record. Red is never downgraded by yellow or Unknown. */
export function mergeSafety(a: TraceSafety, b: TraceSafety): TraceSafety {
  const status = RANK[b.status] > RANK[a.status] ? b.status : a.status;
  if (status === 'unknown') return UNKNOWN_SAFETY;
  return { status, direct: a.direct || b.direct, downstream: a.downstream || b.downstream };
}

export const SAFETY_LABEL: Record<SafetyStatus, string> = {
  compromised: 'Compromised',
  impacted: 'Impacted / Suspicious',
  unknown: 'Unknown',
};

export function safetyBasis(s: TraceSafety): string {
  if (s.status === 'unknown') return 'No incident recorded on this record or its recorded inputs. Not certified safe.';
  const parts: string[] = [];
  if (s.direct) parts.push('an incident was logged directly on this record');
  if (s.downstream) parts.push('it is recorded downstream of a logged incident');
  const why = parts.length ? parts.join(' and ') : 'the server classification';
  return `${SAFETY_LABEL[s.status]} because ${why}.${s.status === 'impacted' ? ' Does not by itself confirm a recall decision or market withdrawal.' : ''}`;
}
