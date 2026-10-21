import type { TraceBatch, TraceMatch, TraceSearch } from '@/lib/api';

export const TRACE_TZ = 'Asia/Gaza';
export type DateRange = 'all' | '7d' | '30d';
export const DATE_RANGE_LABEL: Record<DateRange, string> = { all: 'All Time', '7d': 'Last 7 Days', '30d': 'Last 30 Days' };

export const batchShift = (b: TraceBatch) => b.shift ?? null;
export const batchQuantityKg = (b: TraceBatch) => {
  const q = b.quantityKg;
  return q === undefined || q === null || String(q).trim() === '' ? null : String(q);
};

const dayFmt = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Calendar day (YYYY-MM-DD) in Asia/Gaza for a recorded production value, or null if unparseable. */
export function productionDay(value: string | null | undefined, tz = TRACE_TZ): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  // Timestamp with explicit zone: convert to the plant calendar day.
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(v)) {
    const d = new Date(v.replace(' ', 'T'));
    return Number.isNaN(d.getTime()) ? null : dayFmt(tz).format(d);
  }
  // Zone-less historical timestamp: retain its recorded calendar date; do not assign a timezone.
  const m = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}/.exec(v);
  return m ? m[1] : null;
}

/** Latest production day across the match's linked batches. */
export function matchProductionDay(m: TraceMatch, tz = TRACE_TZ): string | null {
  let best: string | null = null;
  for (const b of m.batches) {
    const d = productionDay(b.producedAt, tz);
    if (d && (!best || d > best)) best = d;
  }
  return best;
}

export function todayIn(tz = TRACE_TZ, now = new Date()) {
  return dayFmt(tz).format(now);
}

export function shiftDay(day: string, delta: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export interface RankedMatch { match: TraceMatch; index: number; day: string | null }

/** Recorded wall-clock ordering preserves historical timestamps without assigning a timezone. */
function latestRecordedTime(match: TraceMatch): string {
  return match.batches.map(b => b.producedAt?.replace('T', ' ') ?? '').sort().at(-1) ?? '';
}

/** Newest production day/time first; unknown dates last; exact ties keep API order. */
export function rankMatches(data: TraceSearch, range: DateRange, now = new Date(), tz = TRACE_TZ): RankedMatch[] {
  const rows = data.matches.map((match, index) => ({ match, index, day: matchProductionDay(match, tz) }));
  let out = rows;
  if (range !== 'all') {
    const today = todayIn(tz, now);
    const from = shiftDay(today, range === '7d' ? -6 : -29);
    out = rows.filter(r => r.day !== null && r.day >= from && r.day <= today);
  }
  return [...out].sort((a, b) => {
    if (a.day === b.day) {
      const left = latestRecordedTime(a.match);
      const right = latestRecordedTime(b.match);
      return left === right ? a.index - b.index : left < right ? 1 : -1;
    }
    if (a.day === null) return 1;
    if (b.day === null) return -1;
    return a.day < b.day ? 1 : -1;
  });
}

/** Keep only the exact type/id match from a response (ids can collide across record types). */
export function selectExactMatch(data: TraceSearch, type: TraceMatch['type'], id: string): TraceSearch {
  return { ...data, matches: data.matches.filter(m => m.type === type && m.id === id) };
}
