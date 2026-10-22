import { useId, useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ShieldOff } from 'lucide-react';
import {
  AccessGrantInputRole,
  getGetAccessQueryKey,
  getListAccessUsersQueryKey,
  useListAccessUsers,
  useUpdateUserAccess,
  type AccessContext,
  type AccessUser,
  type ProductionLine,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/shared/ui/page-header';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { AccessGate, RetryButton } from '@/app/access-gate';
import { errorMessage, errorStatus, retryPolicy } from '@/app/session';
import { cn } from '@/lib/utils';
import { AdminInvitationsSection } from './admin-invitations';

const ROLES = Object.values(AccessGrantInputRole);
const ROLE_LABEL: Record<string, string> = {
  production: 'Production',
  supervisor: 'Supervisor',
  sales: 'Sales',
  quality: 'Quality',
  manager: 'Manager',
  admin: 'Administrator',
};
const NEW_KEY = '__new__';

export function AccessPage() {
  useDocumentTitle('Access management');
  return <AccessGate>{(access) => <AccessManagement access={access} />}</AccessGate>;
}

function Header() {
  return (
    <PageHeader
      eyebrow="Zahra Foods / Account"
      title="Access management"
      description="Assign roles and production lines to staff. Every change needs a reason and is checked by the server."
    />
  );
}

function AccessManagement({ access }: { access: AccessContext }) {
  if (!access.canManageAccess) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-8">
        <Header />
        <section role="alert" data-testid="status-access-denied" className="flex gap-4 rounded-md border border-card-border border-l-4 border-l-destructive bg-card p-5 sm:p-6">
          <ShieldOff aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
          <div>
            <h2 className="text-lg font-semibold text-card-foreground">Administrators only</h2>
            <p className="mt-2 text-base text-muted-foreground">Your role does not allow managing staff access.</p>
          </div>
        </section>
      </div>
    );
  }
  return (
    <div className="mx-auto w-full max-w-5xl space-y-12">
      <Directory selfSubject={access.subject} />
      <div className="mx-auto w-full max-w-5xl">
        <AdminInvitationsSection />
      </div>
    </div>
  );
}

function Directory({ selfSubject }: { selfSubject: string }) {
  const q = useListAccessUsers({
    query: { queryKey: getListAccessUsersQueryKey(), retry: retryPolicy, refetchOnWindowFocus: false },
  });
  const [selected, setSelected] = useState<string | null>(null);

  if (q.isPending) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-8" aria-busy="true">
        <Header />
        <p className="sr-only" role="status">Loading staff directory</p>
        <div className="grid gap-6 md:grid-cols-[18rem_1fr]">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }

  if (q.isError) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-8">
        <Header />
        <section role="alert" data-testid="status-directory-error" className="flex gap-4 rounded-md border border-card-border border-l-4 border-l-destructive bg-card p-5 sm:p-6">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
          <div className="space-y-3 text-base text-muted-foreground">
            <h2 className="text-lg font-semibold text-card-foreground">Could not load the staff directory</h2>
            <p>{errorMessage(q.error)}</p>
            {errorStatus(q.error) !== 403 ? <RetryButton onClick={() => void q.refetch()} /> : null}
          </div>
        </section>
      </div>
    );
  }

  const { users, lines } = q.data;
  const current = selected === NEW_KEY ? null : users.find((u) => u.subject === selected) ?? null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <Header />
      <div className="grid gap-6 md:grid-cols-[18rem_1fr] md:items-start">
        <nav aria-label="Staff" className="rounded-md border border-card-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="font-semibold text-card-foreground">Staff ({users.length})</h2>
            <Button type="button" size="sm" variant="outline" onClick={() => setSelected(NEW_KEY)} data-testid="button-new-grant" className="min-h-10">
              New grant
            </Button>
          </div>
          {users.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground" data-testid="status-directory-empty">
              No staff in the directory yet. Use New grant with an account identifier.
            </p>
          ) : (
            <ul className="max-h-[32rem] divide-y divide-border overflow-y-auto">
              {users.map((u) => {
                const isSel = u.subject === selected;
                return (
                  <li key={u.subject}>
                    <button
                      type="button"
                      onClick={() => setSelected(u.subject)}
                      aria-current={isSel ? 'true' : undefined}
                      data-testid={`button-user-${u.subject}`}
                      className={cn('flex w-full flex-col items-start gap-0.5 px-4 py-3 text-left hover:bg-muted', isSel && 'border-l-4 border-l-primary bg-accent')}
                    >
                      <span className="font-medium text-card-foreground">
                        {u.name || u.subject}
                        {u.subject === selfSubject ? <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span> : null}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {u.role ? ROLE_LABEL[u.role] ?? u.role : 'No role'} &middot; {u.active ? 'Active' : 'Inactive'} &middot; {u.lineIds.length} line{u.lineIds.length === 1 ? '' : 's'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <div>
          {selected === null ? (
            <div className="rounded-md border border-dashed border-border bg-card px-6 py-12 text-center text-muted-foreground" data-testid="status-no-selection">
              Select a staff member to view and change their access.
            </div>
          ) : selected !== NEW_KEY && !current ? (
            <div className="rounded-md border border-border bg-card p-6 text-muted-foreground">This person is no longer in the directory.</div>
          ) : (
            <GrantForm
              key={current ? `${current.subject}:${current.version}` : NEW_KEY}
              user={current}
              lines={lines}
              selfSubject={selfSubject}
              onReload={() => void q.refetch()}
              onSaved={(subject) => setSelected(subject)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function GrantForm({
  user,
  lines,
  selfSubject,
  onReload,
  onSaved,
}: {
  user: AccessUser | null;
  lines: ProductionLine[];
  selfSubject: string;
  onReload: () => void;
  onSaved: (subject: string) => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const mutation = useUpdateUserAccess();
  const isSelf = !!user && user.subject === selfSubject;
  const [subject, setSubject] = useState(user?.subject ?? '');
  const [role, setRole] = useState<string>(user?.role ?? '');
  const [active, setActive] = useState(user?.active ?? true);
  const [lineIds, setLineIds] = useState<number[]>(user?.lineIds ?? []);
  const [canCorrect, setCanCorrect] = useState(user?.canCorrectApproved ?? false);
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const unknownLines = useMemo(() => (user?.lineIds ?? []).filter((lid) => !lines.some((l) => l.id === lid)), [user, lines]);
  const status = mutation.isError ? errorStatus(mutation.error) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    const subj = subject.trim();
    if (!subj) return setLocalError('Enter the account identifier.');
    if (!role) return setLocalError('Choose a role.');
    if (!reason.trim()) return setLocalError('Enter a reason for this change.');
    if (reason.length > 1000) return setLocalError('Reason must be 1000 characters or fewer.');
    setLocalError(null);
    mutation.mutate(
      {
        subject: encodeURIComponent(subj),
        data: {
          role: role as AccessGrantInputRole,
          active,
          lineIds: lineIds.filter((lid) => lines.some((l) => l.id === lid)),
          canCorrectApproved: canCorrect,
          version: user?.version ?? 0,
          reason: reason.trim(),
        },
      },
      {
        onSuccess: () => {
          setSavedMsg('Access saved.');
          void queryClient.invalidateQueries({ queryKey: getListAccessUsersQueryKey() });
          void queryClient.invalidateQueries({ queryKey: getGetAccessQueryKey() });
          onSaved(subj);
        },
      },
    );
  };

  const toggleLine = (lid: number) => setLineIds((cur) => (cur.includes(lid) ? cur.filter((x) => x !== lid) : [...cur, lid]));
  const field = 'block min-h-11 w-full rounded-md border-2 border-input bg-background px-3 text-base';
  const box = 'h-5 w-5 shrink-0 accent-[hsl(var(--primary))]';

  return (
    <form onSubmit={submit} noValidate aria-labelledby={`${id}-title`} className="space-y-6 rounded-md border border-card-border bg-card p-5 sm:p-6" data-testid="form-grant">
      <div>
        <h2 id={`${id}-title`} className="text-xl font-semibold text-card-foreground">
          {user ? user.name || user.subject : 'New access grant'}
        </h2>
        {user ? (
          <p className="mt-1 break-all font-mono text-xs text-muted-foreground" data-testid="text-edit-subject">
            {user.subject} &middot; version {user.version}
          </p>
        ) : null}
      </div>

      {isSelf ? (
        <p role="status" className="rounded-md border-l-4 border-l-primary bg-muted p-4 text-base" data-testid="status-self-edit">
          This is your own account. You can manage it as an administrator. At least one active administrator must remain.
        </p>
      ) : null}

      <fieldset disabled={mutation.isPending} className="space-y-6 disabled:opacity-70">
      {!user ? (
        <div className="space-y-1">
          <label htmlFor={`${id}-subject`} className="block font-semibold">Account identifier</label>
          <input id={`${id}-subject`} value={subject} onChange={(e) => setSubject(e.target.value)} className={cn(field, 'font-mono')} data-testid="input-subject" autoComplete="off" />
          <p className="text-sm text-muted-foreground">Shown to the staff member on their access-not-set-up screen.</p>
        </div>
      ) : null}

      <div className="space-y-1">
        <label htmlFor={`${id}-role`} className="block font-semibold">Role</label>
        <select id={`${id}-role`} value={role} onChange={(e) => setRole(e.target.value)} className={cn(field, 'sm:max-w-xs')} data-testid="select-role">
          <option value="">Choose a role</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>{ROLE_LABEL[r]}</option>
          ))}
        </select>
      </div>

      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className={box} data-testid="checkbox-active" />
        <span><span className="font-semibold">Active</span> <span className="text-sm text-muted-foreground">Inactive accounts cannot use the workspace.</span></span>
      </label>

      <fieldset className="space-y-2">
        <legend className="font-semibold">Production lines</legend>
        {role === 'admin' ? <p className="text-sm text-muted-foreground">Active administrators have access to every line automatically. These assignments apply only if this account changes to a non-administrator role.</p> : null}
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">No production lines are configured.</p>
        ) : (
          <div className="grid gap-1 sm:grid-cols-2">
            {lines.map((l) => (
              <label key={l.id} className="flex min-h-11 items-center gap-3 rounded-md px-2 hover:bg-muted">
                <input type="checkbox" checked={lineIds.includes(l.id)} onChange={() => toggleLine(l.id)} className={box} data-testid={`checkbox-line-${l.id}`} />
                <span>{l.name}</span>
              </label>
            ))}
          </div>
        )}
        {unknownLines.length > 0 ? (
          <p className="text-sm text-destructive">Line IDs {unknownLines.join(', ')} no longer exist and will be removed on save.</p>
        ) : null}
      </fieldset>

      <div className="rounded-md border-2 border-dashed border-border p-4">
        <label className="flex items-start gap-3">
          <input type="checkbox" checked={role === 'admin' || canCorrect} disabled={role === 'admin'} onChange={(e) => setCanCorrect(e.target.checked)} className={cn(box, 'mt-0.5')} data-testid="checkbox-correct-approved" />
          <span>
            <span className="font-semibold">Allow correcting approved records</span>
            {role === 'admin' ? <span className="block text-sm text-muted-foreground">Included automatically for active administrators.</span> : null}
            <span className="block text-sm text-muted-foreground">For non-administrators, this must be explicitly granted and applies only to assigned lines.</span>
          </span>
        </label>
      </div>

      <div className="space-y-1">
        <label htmlFor={`${id}-reason`} className="block font-semibold">Reason for change</label>
        <textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} className={cn(field, 'py-2')} data-testid="input-reason" />
        <p className="text-right text-xs text-muted-foreground">{reason.length}/1000</p>
      </div>
      </fieldset>

      <div aria-live="polite" className="space-y-3">
        {localError ? <p role="alert" className="font-medium text-destructive" data-testid="text-form-error">{localError}</p> : null}
        {mutation.isError && status === 409 ? (
          <div role="alert" className="rounded-md border-l-4 border-l-destructive bg-muted p-4" data-testid="status-save-conflict">
            <p className="font-semibold">Someone else changed this access since you opened it.</p>
            <p className="text-sm text-muted-foreground">Reload to see the latest values, then make your change again.</p>
            <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={onReload} data-testid="button-reload-directory">Reload</Button>
          </div>
        ) : mutation.isError ? (
          <p role="alert" className="font-medium text-destructive" data-testid="text-save-error">Save failed: {errorMessage(mutation.error)}</p>
        ) : null}
        {savedMsg ? (
          <p role="status" className="flex items-center gap-2 font-medium text-primary" data-testid="text-save-success">
            <CheckCircle2 aria-hidden="true" className="h-5 w-5" /> {savedMsg}
          </p>
        ) : null}
      </div>

      <Button type="submit" disabled={mutation.isPending} className="min-h-11 w-full sm:w-auto" data-testid="button-save-access">
        {mutation.isPending ? 'Saving' : 'Save access'}
      </Button>
    </form>
  );
}
