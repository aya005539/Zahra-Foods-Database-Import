import { type ReactNode } from 'react';
import { AlertTriangle, LogIn, RotateCw, ShieldOff } from 'lucide-react';
import type { AccessContext } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/shared/ui/page-header';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { errorMessage, errorStatus, useSession } from './session';

function Panel({
  tone = 'neutral',
  icon,
  title,
  children,
  testId,
}: {
  tone?: 'neutral' | 'warning';
  icon: ReactNode;
  title: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section
      role={tone === 'warning' ? 'alert' : 'status'}
      aria-labelledby={`${testId}-title`}
      data-testid={testId}
      className={`flex gap-4 rounded-md border border-card-border border-l-4 bg-card p-5 sm:p-6 ${
        tone === 'warning' ? 'border-l-destructive' : 'border-l-primary'
      }`}
    >
      <span aria-hidden="true" className={`mt-0.5 shrink-0 ${tone === 'warning' ? 'text-destructive' : 'text-primary'}`}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <h2 id={`${testId}-title`} className="text-lg font-semibold text-card-foreground">
          {title}
        </h2>
        <div className="mt-2 space-y-3 text-base leading-relaxed text-muted-foreground">{children}</div>
      </div>
    </section>
  );
}

function GateLayout({ title, children }: { title: string; children: ReactNode }) {
  useDocumentTitle(title);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <PageHeader eyebrow="Zahra Foods / Account" title={title} />
      {children}
    </div>
  );
}

export function GateLoading({ label }: { label: string }) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6" aria-busy="true" data-testid="status-loading">
      <p className="sr-only" role="status">
        {label}
      </p>
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-10 w-3/4" />
      <Skeleton className="h-28 w-full" />
      <p aria-hidden="true" className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
    </div>
  );
}

export function RetryButton({ onClick, testId = 'button-retry' }: { onClick: () => void; testId?: string }) {
  return (
    <Button type="button" onClick={onClick} data-testid={testId} className="min-h-11">
      <RotateCw aria-hidden="true" className="mr-2 h-4 w-4" />
      Try again
    </Button>
  );
}

/**
 * Resolves identity and server permissions before rendering protected children.
 * Renders explicit loading, error, sign-in and not-provisioned views.
 */
export function AccessGate({ children }: { children: (access: AccessContext) => ReactNode }) {
  const { auth, access, accessLoading, accessError, refetchAccess, signOut } = useSession();

  if (auth.isLoading) return <GateLoading label="Checking your sign-in" />;

  if (auth.error) {
    return (
      <GateLayout title="Cannot confirm your identity">
        <Panel tone="warning" icon={<AlertTriangle className="h-6 w-6" />} title="Identity service unavailable" testId="status-auth-error">
          <p>
            The workspace could not reach the sign-in service. You have not been signed out. Check your connection and
            try again.
          </p>
          <p className="font-mono text-sm">{auth.error.message}</p>
          <RetryButton onClick={auth.retry} />
        </Panel>
      </GateLayout>
    );
  }

  if (!auth.isAuthenticated) {
    return (
      <GateLayout title="Sign in to continue">
        <Panel icon={<LogIn className="h-6 w-6" />} title="Staff sign-in required" testId="status-signed-out">
          <p>Production records are restricted to Zahra Foods staff. Sign in with your work account.</p>
          <Button type="button" onClick={auth.login} data-testid="button-login" className="min-h-11">
            <LogIn aria-hidden="true" className="mr-2 h-4 w-4" />
            Sign in
          </Button>
        </Panel>
      </GateLayout>
    );
  }

  if (accessLoading) return <GateLoading label="Loading your permissions" />;

  if (accessError) {
    const status = errorStatus(accessError);
    if (status === 401) {
      return (
        <GateLayout title="Session expired">
          <Panel tone="warning" icon={<LogIn className="h-6 w-6" />} title="Please sign in again" testId="status-session-expired">
            <p>Your session is no longer valid. Protected content has been hidden.</p>
            <Button type="button" onClick={auth.login} data-testid="button-login" className="min-h-11">
              Sign in again
            </Button>
          </Panel>
        </GateLayout>
      );
    }
    return (
      <GateLayout title="Permissions unavailable">
        <Panel tone="warning" icon={<AlertTriangle className="h-6 w-6" />} title="Could not load your permissions" testId="status-access-error">
          <p>
            Protected content is hidden until your current permissions can be confirmed. You are still signed in.
          </p>
          <p className="font-mono text-sm">{errorMessage(accessError)}</p>
          <RetryButton onClick={refetchAccess} />
        </Panel>
      </GateLayout>
    );
  }

  if (!access) return <GateLoading label="Loading your permissions" />;

  if (!access.active || access.role === null) {
    return (
      <GateLayout title="Access not set up">
        <Panel icon={<ShieldOff className="h-6 w-6" />} title="Your account has no active access" testId="status-unprovisioned">
          <p>
            You are signed in, but no active role has been assigned to your account. Contact your site administrator and
            give them the account identifier below.
          </p>
          <dl className="rounded-md border border-border bg-muted px-4 py-3">
            <dt className="font-mono text-xs uppercase tracking-[0.14em]">Account identifier</dt>
            <dd className="mt-1 break-all font-mono text-base text-foreground" data-testid="text-subject">
              {access.subject}
            </dd>
          </dl>
          <Button type="button" variant="outline" onClick={signOut} data-testid="button-logout-unprovisioned" className="min-h-11">
            Sign out
          </Button>
        </Panel>
      </GateLayout>
    );
  }

  return <>{children(access)}</>;
}
