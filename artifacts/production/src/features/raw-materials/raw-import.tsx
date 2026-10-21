import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DatabaseZap } from 'lucide-react';
import {
  getGetRawMaterialQueryKey,
  getGetRawSupplierQueryKey,
  getListRawMaterialGroupsQueryKey,
  getListRawSupplierGroupsQueryKey,
  getListRawMaterialsQueryKey,
  getListRawSuppliersQueryKey,
  getPreviewRawNameImportQueryKey,
  useApplyRawNameImport,
  usePreviewRawNameImport,
  type RawImportReview,
} from '@workspace/api-client-react';
import { errorMessage, errorStatus } from '@/app/session';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ListSkeleton } from './raw-shared';

type Item = RawImportReview['items'][number];

function ShownName({ n }: { n: string | null }) {
  if (n === null) return <span className="italic text-muted-foreground">Name not recorded</span>;
  if (n.trim() === '') return <span className="italic text-muted-foreground">(blank: {JSON.stringify(n)})</span>;
  return <span className="whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-sm">&ldquo;{n}&rdquo;</span>;
}

const STATUS_LABEL: Record<Item['status'], string> = { create: 'Will register', existing: 'Already registered', review: 'Needs review (not imported)' };

function unavailable(err: unknown) {
  const s = errorStatus(err);
  if (s === 403) return `Import is unavailable here (${errorMessage(err)}). It only runs in development for active admins.`;
  if (s === 401) return `Sign in again as an admin (${errorMessage(err)}).`;
  return errorMessage(err);
}

function Body() {
  const qc = useQueryClient();
  const preview = usePreviewRawNameImport({ query: { queryKey: getPreviewRawNameImportQueryKey(), retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false } });
  const apply = useApplyRawNameImport();
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<RawImportReview | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (preview.isLoading) return <ListSkeleton rows={3} />;
  if (preview.isError)
    return <p role="alert" data-testid="error-raw-import" className="rounded-md border-l-4 border-l-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">{unavailable(preview.error)}</p>;
  const d = preview.data;
  if (!d) return null;

  if (result)
    return (
      <div role="status" data-testid="status-raw-import-done" className="space-y-2 rounded-md bg-primary/10 px-4 py-3 text-sm">
        <p className="font-semibold">Import applied.</p>
        <p className="font-mono">Created {result.created} / Skipped {result.skipped} / Review {result.review}</p>
        <p className="text-muted-foreground">Historical receipts are unchanged and still show their recorded names.</p>
      </div>
    );

  const count = (k: Item['kind'], st: Item['status']) => d.items.filter((i) => i.kind === k && i.status === st).length;
  const creates = d.items.filter((i) => i.status === 'create').length;
  const reviews = d.items.filter((i) => i.status === 'review');

  const run = () => {
    if (!confirmed || apply.isPending) return;
    setErr(null);
    apply.mutate(
      { data: { token: d.token, confirm: true } },
      {
        onSuccess: (r) => {
          setResult(r);
          void Promise.all([
            qc.invalidateQueries({ queryKey: getListRawMaterialsQueryKey() }),
            qc.invalidateQueries({ queryKey: getListRawSuppliersQueryKey() }),
            qc.invalidateQueries({ queryKey: getGetRawMaterialQueryKey() }),
            qc.invalidateQueries({ queryKey: getListRawMaterialGroupsQueryKey() }),
            qc.invalidateQueries({ queryKey: getListRawSupplierGroupsQueryKey() }),
            qc.invalidateQueries({ queryKey: getGetRawSupplierQueryKey() }),
          ]);
        },
        onError: (e) => setErr(errorStatus(e) === 409 ? `The data changed since this preview (${errorMessage(e)}). Close and reopen to review again.` : unavailable(e)),
      },
    );
  };

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-3 gap-2 text-center" data-testid="text-raw-import-counts">
        {(['materials', 'suppliers'] as const).map((k) => (
          <div key={k} className="col-span-3 grid grid-cols-3 gap-2">
            {(['create', 'existing', 'review'] as const).map((st) => (
              <div key={st} className="rounded-md border border-border bg-muted/40 px-2 py-2">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{k} {st}</dt>
                <dd className="text-xl font-semibold" data-testid={`count-import-${k}-${st}`}>{count(k, st)}</dd>
              </div>
            ))}
          </div>
        ))}
      </dl>
      {d.items.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">No recorded names found to import.</p>
      ) : (
        <ul className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-border p-2" aria-label="Names found on receipts">
          {d.items.map((i, idx) => (
            <li key={idx} className="flex flex-wrap items-center justify-between gap-2 rounded px-2 py-1 text-sm" data-testid={`row-import-${idx}`}>
              <span className="min-w-0 flex-1"><span className="mr-2 font-mono text-[10px] uppercase text-muted-foreground">{i.kind === 'materials' ? 'Material' : 'Supplier'}</span><ShownName n={i.name} /></span>
              <span className={i.status === 'review' ? 'text-destructive' : i.status === 'create' ? 'text-primary' : 'text-muted-foreground'}>{STATUS_LABEL[i.status]}</span>
            </li>
          ))}
        </ul>
      )}
      {reviews.length > 0 ? (
        <p className="text-sm text-muted-foreground">{reviews.length} entr{reviews.length === 1 ? 'y is' : 'ies are'} blank, invalid or ambiguous and will be skipped. Register them by hand if needed.</p>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={confirmed} disabled={creates === 0} onCheckedChange={(v) => setConfirmed(v === true)} data-testid="checkbox-raw-import-confirm" />
        <span>I reviewed the list. Register {creates} new catalog entr{creates === 1 ? 'y' : 'ies'} with names exactly as shown. Historical receipts stay unchanged.</span>
      </label>
      {err ? <p role="alert" data-testid="error-raw-import-apply" className="text-sm text-destructive">{err}</p> : null}
      <Button type="button" disabled={!confirmed || creates === 0 || apply.isPending} onClick={run} className="min-h-11" data-testid="button-raw-import-apply">
        {apply.isPending ? 'Importing...' : `Import ${creates} name${creates === 1 ? '' : 's'}`}
      </Button>
    </div>
  );
}

/** Admin-only review of recorded names before registering them. Never applies automatically. */
export function ImportNamesPanel() {
  const [open, setOpen] = useState(false);
  return (
    <section className="space-y-3 rounded-md border border-dashed border-foreground/30 bg-card p-5" aria-labelledby="raw-import-title">
      <div className="flex items-center gap-2">
        <DatabaseZap className="h-5 w-5 text-primary" aria-hidden="true" />
        <h2 id="raw-import-title" className="text-lg font-semibold">Import existing names</h2>
      </div>
      <p className="text-sm text-muted-foreground">Review names recorded on receipts and register them in the catalogs. Development only.</p>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" className="min-h-11" data-testid="button-raw-import-open">Review import</Button>
        </DialogTrigger>
        <DialogContent className="max-w-2xl" data-testid="dialog-raw-import">
          <DialogHeader>
            <DialogTitle>Import existing names</DialogTitle>
            <DialogDescription>Nothing is registered until you confirm and click Import.</DialogDescription>
          </DialogHeader>
          {open ? <Body /> : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
