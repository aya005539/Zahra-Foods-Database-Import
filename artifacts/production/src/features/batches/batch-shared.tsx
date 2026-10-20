import { useEffect, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { getGetAccessQueryKey } from '@workspace/api-client-react';
import { RetryButton } from '@/app/access-gate';
import { errorMessage, errorStatus } from '@/app/session';

export const NOT_RECORDED = 'Not recorded';

/** Raw recorded text, or null if missing/blank. Never transforms the value. */
export function recorded(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return v.trim() === '' ? null : v;
}

export function Missing() {
  return <span className="italic text-muted-foreground">{NOT_RECORDED}</span>;
}

export function Value({ v, mono }: { v: string | null | undefined; mono?: boolean }) {
  const r = recorded(v);
  if (r === null) return <Missing />;
  return <span className={mono ? 'font-mono' : undefined}>{r}</span>;
}

/** Quantity is a decimal string; "0" is preserved as a real recorded value. */
export function Quantity({ v }: { v: string | null | undefined }) {
  const r = recorded(v);
  if (r === null) return <Missing />;
  return (
    <span className="font-mono tabular-nums">
      {r} <span className="text-muted-foreground">kg</span>
    </span>
  );
}

/** Timestamps are shown exactly as recorded; no parsing or timezone conversion. */
export function Recorded({ v }: { v: string | null | undefined }) {
  const r = recorded(v);
  if (r === null) return <Missing />;
  return <span className="font-mono tabular-nums">{r}</span>;
}

export function lineLabel(lineName: string | null, lineId: number | null) {
  const n = recorded(lineName);
  if (n) return n;
  if (lineId !== null) return `Line ${lineId} (name not recorded)`;
  return null;
}

/** On 401/403 re-read permissions so the access gate catches up. */
export function useRefreshAccessOnDenied(err: unknown, isError: boolean) {
  const qc = useQueryClient();
  const s = isError ? errorStatus(err) : null;
  const denied = s === 401 || s === 403;
  useEffect(() => {
    if (denied) void qc.invalidateQueries({ queryKey: getGetAccessQueryKey() });
  }, [denied, qc]);
  return denied;
}

export function ErrorPanel({
  title,
  err,
  onRetry,
  testId,
  children,
}: {
  title: string;
  err?: unknown;
  onRetry?: () => void;
  testId: string;
  children?: ReactNode;
}) {
  return (
    <section role="alert" data-testid={testId} className="flex gap-4 rounded-md border border-card-border border-l-4 border-l-destructive bg-card p-5 sm:p-6">
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
      <div className="min-w-0 space-y-3 text-base text-muted-foreground">
        <h2 className="text-lg font-semibold text-card-foreground">{title}</h2>
        {children}
        {err !== undefined ? <p className="break-words font-mono text-sm">{errorMessage(err)}</p> : null}
        {onRetry ? <RetryButton onClick={onRetry} testId={`${testId}-retry`} /> : null}
      </div>
    </section>
  );
}

export const focusRing = 'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
