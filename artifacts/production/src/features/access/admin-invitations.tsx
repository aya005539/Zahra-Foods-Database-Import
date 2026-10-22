import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, MailPlus, ShieldAlert } from 'lucide-react';
import {
  getGetAccessQueryKey,
  getListAdminInvitationsQueryKey,
  useCancelAdminInvitation,
  useCreateAdminInvitation,
  useListAdminInvitations,
  type AdminInvitation,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { RetryButton } from '@/app/access-gate';
import { errorMessage, errorStatus, retryPolicy } from '@/app/session';
import { cn } from '@/lib/utils';

const field = 'block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base';
const STATUS_LABEL: Record<AdminInvitation['status'], string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  revoked: 'Revoked',
  expired: 'Expired',
};
const STATUS_CLASS: Record<AdminInvitation['status'], string> = {
  pending: 'border-primary text-primary',
  accepted: 'border-border bg-muted text-card-foreground',
  revoked: 'border-destructive text-destructive',
  expired: 'border-border text-muted-foreground',
};

function fmt(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function useForbiddenRefresh() {
  const qc = useQueryClient();
  return (err: unknown) => {
    if (errorStatus(err) === 403) void qc.invalidateQueries({ queryKey: getGetAccessQueryKey() });
  };
}

export function AdminInvitationsSection() {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-6" data-testid="section-admin-invitations">
      <div className="border-t border-border pt-8">
        <h2 id={`${id}-title`} className="text-2xl font-semibold text-card-foreground">Administrator invitations</h2>
        <p className="mt-2 max-w-3xl text-base text-muted-foreground">
          Invite someone by email to become a full administrator. No email is sent. The invitation works once, for seven days, and only
          when the person signs in with a verified account using exactly this email address.
        </p>
      </div>
      <div className="grid gap-6 md:grid-cols-[22rem_1fr] md:items-start">
        <InviteForm />
        <InvitationList />
      </div>
    </section>
  );
}

function InviteForm() {
  const id = useId();
  const qc = useQueryClient();
  const onForbidden = useForbiddenRefresh();
  const mutation = useCreateAdminInvitation();
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [created, setCreated] = useState<AdminInvitation | null>(null);
  const status = mutation.isError ? errorStatus(mutation.error) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setCreated(null);
    const em = email.trim();
    if (!em) return setLocalError('Enter the email address to invite.');
    if (em.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return setLocalError('Enter a valid email address.');
    if (!reason.trim()) return setLocalError('Enter a reason for this invitation.');
    if (reason.length > 1000) return setLocalError('Reason must be 1000 characters or fewer.');
    if (!understood) return setLocalError('Confirm that this grants full administrator access.');
    setLocalError(null);
    mutation.mutate(
      { data: { email: em, reason: reason.trim() } },
      {
        onSuccess: (inv) => {
          setCreated(inv);
          setEmail('');
          setReason('');
          setUnderstood(false);
          void qc.invalidateQueries({ queryKey: getListAdminInvitationsQueryKey() });
        },
        onError: onForbidden,
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate aria-labelledby={`${id}-title`} className="space-y-5 rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-admin-invite">
      <h3 id={`${id}-title`} className="flex items-center gap-2 text-lg font-semibold text-card-foreground">
        <MailPlus aria-hidden="true" className="h-5 w-5 text-primary" /> New invitation
      </h3>
      <fieldset disabled={mutation.isPending} className="space-y-5 disabled:opacity-70">
        <div className="space-y-1">
          <label htmlFor={`${id}-email`} className="block font-semibold">Email address</label>
          <input id={`${id}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="off" className={cn(field, 'font-mono')} data-testid="input-invite-email" aria-describedby={`${id}-email-help`} />
          <p id={`${id}-email-help`} className="text-sm text-muted-foreground">Matched ignoring case and surrounding spaces. Aliases such as plus or dot variants are not treated as the same address.</p>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-reason`} className="block font-semibold">Reason</label>
          <textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} className={cn(field, 'py-2')} data-testid="input-invite-reason" />
          <p className="text-right text-xs text-muted-foreground">{reason.length}/1000</p>
        </div>
        <div className="rounded-md border-2 border-dashed border-destructive/60 p-4">
          <label className="flex items-start gap-3">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" data-testid="checkbox-invite-understood" />
            <span className="text-sm">
              <span className="flex items-center gap-1.5 font-semibold text-card-foreground"><ShieldAlert aria-hidden="true" className="h-4 w-4 text-destructive" /> Full administrator access</span>
              <span className="mt-1 block text-muted-foreground">
                I understand the accepted invitation grants every line, every correction and staff access management. Acceptance requires me to still be an active administrator.
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      <div aria-live="polite" className="space-y-3">
        {localError ? <p role="alert" className="font-medium text-destructive" data-testid="text-invite-form-error">{localError}</p> : null}
        {mutation.isError && status === 409 ? (
          <div role="alert" className="rounded-md border-l-4 border-l-destructive bg-muted p-4" data-testid="status-invite-conflict">
            <p className="font-semibold">This email cannot be invited.</p>
            <p className="text-sm text-muted-foreground">{errorMessage(mutation.error)}</p>
            <p className="mt-1 text-sm text-muted-foreground">If they already have access, change their role in the staff directory above instead.</p>
          </div>
        ) : mutation.isError ? (
          <p role="alert" className="font-medium text-destructive" data-testid="text-invite-error">Invitation failed: {errorMessage(mutation.error)}</p>
        ) : null}
        {created ? (
          <p role="status" className="flex items-start gap-2 font-medium text-primary" data-testid="text-invite-success">
            <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
            <span>Invitation created for <span className="break-all font-mono">{created.email}</span>. Valid until {fmt(created.expiresAt)}. Tell them directly; no email was sent.</span>
          </p>
        ) : null}
      </div>

      <Button type="submit" disabled={mutation.isPending} className="min-h-11 w-full" data-testid="button-create-invite">
        {mutation.isPending ? 'Creating' : 'Create invitation'}
      </Button>
    </form>
  );
}

function InvitationList() {
  const [page, setPage] = useState(1);
  const onForbidden = useForbiddenRefresh();
  const params = { page };
  const q = useListAdminInvitations(params, {
    query: { queryKey: getListAdminInvitationsQueryKey(params), retry: retryPolicy, refetchOnWindowFocus: false },
  });
  const [revoking, setRevoking] = useState<AdminInvitation | null>(null);
  const [lastError, setLastError] = useState<unknown>(null);

  if (q.isError && q.error !== lastError) {
    setLastError(q.error);
    onForbidden(q.error);
  }

  return (
    <div className="rounded-md border border-card-border bg-card" data-testid="panel-invitations">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h3 className="font-semibold text-card-foreground">Invitations <span className="text-sm font-normal text-muted-foreground">newest first</span></h3>
        <span className="text-sm text-muted-foreground" data-testid="text-invite-page">Page {page}</span>
      </div>

      {q.isPending ? (
        <div className="space-y-3 p-4" aria-busy="true">
          <p className="sr-only" role="status">Loading invitations</p>
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : q.isError ? (
        <div role="alert" className="flex gap-3 p-4" data-testid="status-invitations-error">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="space-y-3 text-muted-foreground">
            <p className="font-semibold text-card-foreground">Could not load invitations</p>
            <p>{errorMessage(q.error)}</p>
            {errorStatus(q.error) !== 403 ? <RetryButton onClick={() => void q.refetch()} testId="button-retry-invitations" /> : null}
          </div>
        </div>
      ) : q.data.items.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground" data-testid="status-invitations-empty">
          {page === 1 ? 'No administrator invitations yet.' : 'No invitations on this page.'}
        </p>
      ) : (
        <ul className={cn('divide-y divide-border', q.isFetching && 'opacity-70')}>
          {q.data.items.map((inv) => (
            <li key={inv.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between" data-testid={`row-invitation-${inv.id}`}>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-all font-mono text-sm font-medium text-card-foreground" data-testid={`text-invitation-email-${inv.id}`}>{inv.email}</span>
                  <span className={cn('rounded border px-2 py-0.5 text-xs font-semibold', STATUS_CLASS[inv.status])} data-testid={`status-invitation-${inv.id}`}>
                    {STATUS_LABEL[inv.status]}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground break-words">{inv.reason}</p>
                <p className="text-xs text-muted-foreground">
                  Created {fmt(inv.createdAt)} &middot; {inv.status === 'expired' ? 'Expired' : 'Expires'} {fmt(inv.expiresAt)}
                </p>
                {inv.status === 'accepted' ? (
                  <p className="text-xs text-muted-foreground">
                    Accepted {fmt(inv.acceptedAt)}{inv.acceptedSubject ? <> by <span className="break-all font-mono">{inv.acceptedSubject}</span></> : null}. Manage this account in the staff directory.
                  </p>
                ) : null}
              </div>
              {inv.status === 'pending' || inv.status === 'expired' ? (
                <Button type="button" size="sm" variant="outline" className="min-h-10 shrink-0 self-start" onClick={() => setRevoking(inv)} data-testid={`button-revoke-${inv.id}`}>
                  Revoke
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {q.data && (page > 1 || q.data.hasMore) ? (
        <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
          <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={page <= 1 || q.isFetching} onClick={() => setPage((p) => Math.max(1, p - 1))} data-testid="button-invites-prev">Newer</Button>
          <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={!q.data.hasMore || q.isFetching} onClick={() => setPage((p) => p + 1)} data-testid="button-invites-next">Older</Button>
        </div>
      ) : null}

      <RevokeDialog invitation={revoking} onClose={() => setRevoking(null)} />
    </div>
  );
}

function RevokeDialog({ invitation, onClose }: { invitation: AdminInvitation | null; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const onForbidden = useForbiddenRefresh();
  const mutation = useCancelAdminInvitation();
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const close = () => {
    if (mutation.isPending) return;
    setReason('');
    setLocalError(null);
    mutation.reset();
    onClose();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!invitation) return;
    if (!reason.trim()) return setLocalError('Enter a reason for revoking.');
    if (reason.length > 1000) return setLocalError('Reason must be 1000 characters or fewer.');
    setLocalError(null);
    mutation.mutate(
      { id: encodeURIComponent(invitation.id), data: { reason: reason.trim() } },
      {
        onSuccess: () => {
          void qc.invalidateQueries({ queryKey: getListAdminInvitationsQueryKey() });
          setReason('');
          mutation.reset();
          onClose();
        },
        onError: (err) => {
          onForbidden(err);
          if (errorStatus(err) === 409) void qc.invalidateQueries({ queryKey: getListAdminInvitationsQueryKey() });
        },
      },
    );
  };

  return (
    <AlertDialog open={!!invitation} onOpenChange={(o) => { if (!o) close(); }}>
      <AlertDialogContent data-testid="dialog-revoke-invitation">
        <form onSubmit={submit} noValidate className="space-y-4">
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke administrator invitation?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="break-all font-mono">{invitation?.email}</span> will no longer be able to use this invitation. This cannot be undone; a new invitation would be needed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1">
            <label htmlFor={`${id}-reason`} className="block font-semibold">Reason for revoking</label>
            <textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} disabled={mutation.isPending} className={cn(field, 'py-2')} data-testid="input-revoke-reason" />
            <p className="text-right text-xs text-muted-foreground">{reason.length}/1000</p>
          </div>
          <div aria-live="polite">
            {localError ? <p role="alert" className="font-medium text-destructive" data-testid="text-revoke-form-error">{localError}</p> : null}
            {mutation.isError ? (
              <p role="alert" className="font-medium text-destructive" data-testid="text-revoke-error">
                {errorStatus(mutation.error) === 409 ? 'This invitation changed (it may have been accepted or revoked). The list has been refreshed. ' : 'Revoke failed: '}
                {errorMessage(mutation.error)}
              </p>
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={mutation.isPending} className="min-h-11" data-testid="button-revoke-cancel">Keep invitation</AlertDialogCancel>
            <Button type="submit" variant="destructive" disabled={mutation.isPending} className="min-h-11" data-testid="button-revoke-confirm">
              {mutation.isPending ? 'Revoking' : 'Revoke invitation'}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
