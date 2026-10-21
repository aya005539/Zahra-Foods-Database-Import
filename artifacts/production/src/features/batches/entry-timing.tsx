import type { EntryTiming } from '@workspace/api-client-react';

export function EntryTimingBadge({ timing }: { timing: EntryTiming }) {
  return <span title={timing.reason} className="inline-flex rounded border border-border bg-muted px-2 py-1 text-xs font-semibold" data-testid="badge-entry-timing">{timing.status}</span>;
}

export function EntryTimingExplanation({ timing }: { timing: EntryTiming }) {
  return <div className="space-y-2" data-testid="entry-timing-explanation">
    <EntryTimingBadge timing={timing} />
    <p>{timing.reason}</p>
    {timing.window && <p className="break-words text-sm">{timing.window}</p>}
    <p className="text-sm text-muted-foreground">{timing.schedule}</p>
    <p className="text-sm text-muted-foreground">{timing.semantics}</p>
  </div>;
}
