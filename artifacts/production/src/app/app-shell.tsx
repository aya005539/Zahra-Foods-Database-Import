import { type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Factory, LogOut, ShieldCheck } from 'lucide-react';
import { useSession } from './session';
import { cn } from '@/lib/utils';

const NAV_ITEMS: { href: string; label: string; ar?: string; testId: string; isActive: (l: string) => boolean }[] = [
  { href: '/production', label: 'Production', testId: 'link-nav-production', isActive: (l: string) => l === '/' || l === '/production' || l.startsWith('/production/') },
  { href: '/orders', label: 'Orders', testId: 'link-nav-orders', isActive: (l: string) => l === '/orders' || l.startsWith('/orders/') },
  { href: '/finished-lots', label: 'Finished Lots', testId: 'link-nav-finished-lots', isActive: (l: string) => l === '/finished-lots' || l.startsWith('/finished-lots/') },
  { href: '/traceability', label: 'Traceability', testId: 'link-nav-traceability', isActive: (l: string) => l === '/traceability' || l.startsWith('/traceability/') },
  { href: '/raw-materials', label: 'Raw Materials', testId: 'link-nav-raw-materials', isActive: (l: string) => l === '/raw-materials' || l.startsWith('/raw-materials/') },
];

export function AppShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { auth, access, signOut } = useSession();
  const displayName = auth.user
    ? [auth.user.firstName, auth.user.lastName].filter(Boolean).join(' ') || auth.user.email || 'Signed in'
    : null;

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background">
      <a
        href="#main-content"
        data-testid="link-skip-to-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-accent focus:px-4 focus:py-3 focus:font-semibold focus:text-accent-foreground"
      >
        Skip to main content
      </a>

      <header className="border-b-4 border-sidebar-primary bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
              <Factory aria-hidden="true" className="h-5 w-5" />
            </span>
            <div className="leading-tight">
              <p className="text-base font-semibold">Zahra Foods</p>
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-sidebar-foreground/75">
                Production workspace
              </p>
            </div>
          </div>

          <nav aria-label="Main">
            <ul className="flex flex-wrap gap-1">
              {NAV_ITEMS.map((item) => {
                const active = item.isActive(location);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      data-testid={item.testId}
                      className={cn(
                        'inline-flex min-h-11 items-center rounded-md px-4 text-base font-medium focus-visible:outline-sidebar-ring',
                        active
                          ? 'bg-sidebar-accent text-sidebar-accent-foreground underline decoration-sidebar-primary decoration-2 underline-offset-8'
                          : 'text-sidebar-foreground hover:bg-sidebar-accent',
                      )}
                    >
                      {item.label}
                      {item.ar ? <span lang="ar" dir="rtl" className="ml-2 text-sm opacity-80">({item.ar})</span> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {displayName ? (
            <div className="flex flex-wrap items-center gap-2 text-sm sm:ml-auto sm:pl-4" aria-label="Account" role="group">
              <span className="max-w-[14rem] truncate text-sidebar-foreground/85" data-testid="text-account-name">
                {displayName}
              </span>
              {access?.canManageAccess ? (
                <Link
                  href="/access"
                  aria-current={location === '/access' ? 'page' : undefined}
                  data-testid="link-access-management"
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sidebar-foreground hover:bg-sidebar-accent focus-visible:outline-sidebar-ring',
                    location === '/access' && 'bg-sidebar-accent underline decoration-sidebar-primary underline-offset-4',
                  )}
                >
                  <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                  Access
                </Link>
              ) : null}
              <button
                type="button"
                onClick={signOut}
                data-testid="button-logout"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-sidebar-border px-3 text-sidebar-foreground hover:bg-sidebar-accent focus-visible:outline-sidebar-ring"
              >
                <LogOut aria-hidden="true" className="h-4 w-4" />
                Sign out
              </button>
            </div>
          ) : null}
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        aria-labelledby="page-title"
        className="flex-1 px-4 py-10 focus:outline-none sm:px-6 sm:py-14"
      >
        {children}
      </main>

      <footer className="border-t border-border px-4 py-4 text-center text-sm text-muted-foreground">
        Zahra Foods &middot; Production &amp; Batch Management
      </footer>
    </div>
  );
}
