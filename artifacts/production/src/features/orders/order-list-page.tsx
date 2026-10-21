import { useState, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { getListOrdersQueryKey, useListOrders } from '@workspace/api-client-react';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { AccessGate } from '@/app/access-gate';
import { ACCESS_REFRESH_MS, retryPolicy } from '@/app/session';
import { ErrorPanel, Quantity, Recorded, Value, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CapacityPanel, EMPTY_CAPACITY_FILTERS, type CapacityFilters } from './capacity-panel';
import { canEditOrders, canSuggestPlan, isImportedOrder, orderHref } from './order-shared';
import { ReservationsPanel } from './reservations-panel';
import { SuggestPlan } from './plan-builder';

function parsePage(search: string) {
  const p = Number(new URLSearchParams(search).get('page'));
  return Number.isInteger(p) && p >= 1 && p <= 1000000 ? p : 1;
}

export function OrderListPage() {
  useDocumentTitle('Orders');
  return <AccessGate>{(access) => <OrderList canCreate={canEditOrders(access)} />}</AccessGate>;
}

function OrderList({ canCreate }: { canCreate: boolean }) {
  const search = useSearch();
  const [, navigate] = useLocation();
  const page = parsePage(search);
  const requestedTab = new URLSearchParams(search).get('tab');
  const tab = requestedTab === 'capacity' || requestedTab === 'reservations' ? requestedTab : 'orders';
  const [capFilters, setCapFilters] = useState<CapacityFilters>(EMPTY_CAPACITY_FILTERS);
  const switchTab = (t: string) => {
    const sp = new URLSearchParams();
    if (page > 1) sp.set('page', String(page));
    if (t === 'capacity' || t === 'reservations') sp.set('tab', t);
    const qs = sp.toString();
    navigate(qs ? `/orders?${qs}` : '/orders');
  };
  const q = useListOrders({ page }, {
    query: {
      queryKey: getListOrdersQueryKey({ page }),
      retry: retryPolicy,
      refetchInterval: ACCESS_REFRESH_MS,
      refetchOnWindowFocus: 'always',
      staleTime: 0,
      placeholderData: (prev) => prev,
    },
  });
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  const goto = (p: number) => navigate(p === 1 ? '/orders' : `/orders?page=${p}`);

  let body: ReactNode;
  if (q.isError) {
    body = (
      <ErrorPanel
        testId={denied ? 'status-orders-forbidden' : 'status-orders-error'}
        title={denied ? 'Access to orders was refused' : 'Could not load orders'}
        err={denied ? undefined : q.error}
        onRetry={denied ? undefined : () => void q.refetch()}
      >
        <p>{denied ? 'Your permissions may have changed. They are being refreshed now.' : 'Orders are hidden until they can be loaded again.'}</p>
      </ErrorPanel>
    );
  } else if (!q.data) {
    body = (
      <div aria-busy="true" className="space-y-3" data-testid="status-orders-loading">
        <p className="sr-only" role="status">Loading orders</p>
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}
      </div>
    );
  } else {
    const { items, total, pageSize } = q.data;
    const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
    if (items.length === 0) {
      body = page > 1 && total > 0 ? (
        <Notice title="No orders on this page" testId="status-orders-page-empty">
          <p>There are {total} orders, but page {page} is past the end.</p>
          <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={() => goto(1)} data-testid="button-first-page">Go to first page</Button>
        </Notice>
      ) : (
        <Notice title="No orders recorded yet" testId="status-orders-empty">
          <p>{canCreate ? 'Use New order to manually record a customer order received through WhatsApp or phone.' : 'Sales staff manually record customer orders received through WhatsApp or phone. Recorded orders will appear here.'}</p>
        </Notice>
      );
    } else {
      const from = (page - 1) * pageSize + 1;
      const to = from + items.length - 1;
      body = (
        <div className="space-y-4">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground" role="status" data-testid="text-orders-range">
            Showing {from}-{to} of {total}{q.isFetching ? ' / refreshing' : ''}
          </p>
          <ul className="divide-y divide-border rounded-md border border-card-border bg-card" data-testid="list-orders">
            {items.map((o) => (
              <li key={o.orderId}>
                <Link href={orderHref(o.orderId)} className={`grid gap-2 px-5 py-4 hover:bg-muted sm:grid-cols-[1fr_auto] sm:gap-6 sm:px-6 ${focusRing}`} data-testid={`link-order-${o.orderId}`}>
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-base font-semibold text-card-foreground">
                      <Value v={o.customerName} />
                      {isImportedOrder(o) ? <span className="rounded-sm border border-border px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Imported</span> : null}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      <Value v={o.requestedProduct} /> / <Quantity v={o.requestedQtyKg} /> / <Value v={o.channel} />
                    </p>
                  </div>
                  <div className="text-sm sm:text-right">
                    <p><Recorded v={o.orderReceivedAt} /></p>
                    <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">{o.workflowStatus}</p>
                  </div>
                </Link>
                {canSuggestPlan(o) ? <SuggestPlan order={o} /> : null}
              </li>
            ))}
          </ul>
          <nav aria-label="Order pages" className="flex items-center justify-between gap-3">
            <Button type="button" variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => goto(page - 1)} data-testid="button-prev-page">
              <ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" /> Previous
            </Button>
            <span className="font-mono text-sm" data-testid="text-page">Page {page} of {pages}</span>
            <Button type="button" variant="outline" className="min-h-11" disabled={page >= pages} onClick={() => goto(page + 1)} data-testid="button-next-page">
              Next <ChevronRight aria-hidden="true" className="ml-1 h-4 w-4" />
            </Button>
          </nav>
        </div>
      );
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <PageHeader eyebrow="Zahra Foods / Orders" title="Orders" description="Sales staff manually record customer orders received through WhatsApp or phone. No messages are imported automatically. Imported historical orders are read-only." />
      <Tabs value={tab} onValueChange={switchTab} className="space-y-6">
        <TabsList aria-label="Orders sections" data-testid="tabs-orders" className="h-auto flex flex-wrap justify-start">
          <TabsTrigger value="orders" className="min-h-9" data-testid="tab-orders">Orders</TabsTrigger>
          <TabsTrigger value="capacity" className="min-h-9" data-testid="tab-capacity">Capacity Management</TabsTrigger>
          <TabsTrigger value="reservations" className="min-h-9" data-testid="tab-reservations">Production Reservations</TabsTrigger>
        </TabsList>
        <TabsContent value="orders" className="space-y-6">
      {canCreate ? (
        <Link href="/orders/new" className={`inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90 ${focusRing}`} data-testid="link-new-order">
          <Plus aria-hidden="true" className="mr-2 h-4 w-4" /> New order
        </Link>
      ) : null}
      {body}
        </TabsContent>
        <TabsContent value="capacity">
          {tab === 'capacity' ? <CapacityPanel filters={capFilters} onChange={setCapFilters} /> : null}
        </TabsContent>
        <TabsContent value="reservations">
          {tab === 'reservations' ? <ReservationsPanel /> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
