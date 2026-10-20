import { useRef, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { ChevronLeft, Pencil } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetOrderQueryKey,
  getListOrdersQueryKey,
  useCreateOrder,
  useGetOrder,
  useUpdateOrder,
  type Order,
} from '@workspace/api-client-react';
import { PageHeader } from '@/shared/ui/page-header';
import { Notice } from '@/shared/ui/notice';
import { useDocumentTitle } from '@/shared/ui/use-document-title';
import { Skeleton } from '@/components/ui/skeleton';
import { AccessGate } from '@/app/access-gate';
import { ACCESS_REFRESH_MS, errorStatus, retryPolicy } from '@/app/session';
import { ErrorPanel, Quantity, Recorded, Value, focusRing, useRefreshAccessOnDenied } from '@/features/batches/batch-shared';
import { OrderForm } from './order-form';
import { EMPTY_ORDER, canEditOrders, isImportedOrder, orderHref, valuesFromOrder } from './order-shared';

const linkCls = `inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-4 ${focusRing}`;

function BackToOrders() {
  return (
    <Link href="/orders" className={linkCls} data-testid="link-back-orders">
      <ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" /> Back to orders
    </Link>
  );
}

function useOrderIdParam(): string | null {
  const params = useParams<{ orderId?: string }>();
  const raw = params.orderId;
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function useInvalidateOrders() {
  const qc = useQueryClient();
  return async (o: Order) => {
    qc.setQueryData(getGetOrderQueryKey(encodeURIComponent(o.orderId)), o);
    await Promise.all([
      qc.invalidateQueries({ queryKey: getListOrdersQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetOrderQueryKey(encodeURIComponent(o.orderId)) }),
    ]);
  };
}

function NotAllowed() {
  return (
    <Notice title="You cannot record orders" testId="status-orders-readonly">
      <p>Creating and editing orders is limited to sales, manager and admin roles. You can still view orders.</p>
    </Notice>
  );
}

/* ---------- New ---------- */

export function OrderNewPage() {
  useDocumentTitle('New order');
  return (
    <AccessGate>
      {(access) => (
        <div className="mx-auto w-full max-w-4xl space-y-6">
          <BackToOrders />
          <PageHeader eyebrow="Zahra Foods / Orders" title="New order" description="For sales staff to manually record customer orders received through WhatsApp or phone. No messages are imported automatically. Managers and admins can also record orders. Creation time is generated automatically when first saved." />
          {canEditOrders(access) ? <NewOrderForm /> : <NotAllowed />}
        </div>
      )}
    </AccessGate>
  );
}

function NewOrderForm() {
  const create = useCreateOrder();
  const after = useInvalidateOrders();
  const [, navigate] = useLocation();
  return (
    <OrderForm
      initial={EMPTY_ORDER}
      submitLabel="Save order"
      cancelHref="/orders"
      onSave={async (data) => {
        const o = await create.mutateAsync({ data });
        await after(o);
        navigate(orderHref(o.orderId));
        return o;
      }}
    />
  );
}

/* ---------- Shared order loader ---------- */

function useOrder(orderId: string | null) {
  const encoded = orderId ? encodeURIComponent(orderId) : '';
  return useGetOrder(encoded, {
    query: {
      queryKey: getGetOrderQueryKey(encoded),
      enabled: !!orderId,
      retry: retryPolicy,
      refetchInterval: ACCESS_REFRESH_MS,
      refetchOnWindowFocus: 'always',
      staleTime: 0,
    },
  });
}

function OrderLoadState({ orderId, q }: { orderId: string | null; q: ReturnType<typeof useOrder> }): ReactNode {
  const denied = useRefreshAccessOnDenied(q.error, q.isError);
  if (!orderId) {
    return <Notice title="Order not found" testId="status-order-missing"><p>This link does not contain a valid order identifier.</p></Notice>;
  }
  if (q.isError) {
    if (errorStatus(q.error) === 404) {
      return <Notice title="Order not found" testId="status-order-missing"><p>No order <span className="font-mono">{orderId}</span> exists.</p></Notice>;
    }
    return (
      <ErrorPanel
        testId={denied ? 'status-order-forbidden' : 'status-order-error'}
        title={denied ? 'Access to this order was refused' : 'Could not load this order'}
        err={denied ? undefined : q.error}
        onRetry={denied ? undefined : () => void q.refetch()}
      >
        <p>{denied ? 'Your permissions may have changed. They are being refreshed now.' : 'The record is hidden until it can be loaded again.'}</p>
      </ErrorPanel>
    );
  }
  return (
    <div aria-busy="true" className="space-y-3" data-testid="status-order-loading">
      <p className="sr-only" role="status">Loading order</p>
      {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
    </div>
  );
}

/* ---------- Detail ---------- */

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="grid gap-1 px-5 py-4 sm:grid-cols-[14rem_1fr] sm:gap-6 sm:px-6">
      <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-base text-card-foreground">
        {children}
        {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      </dd>
    </div>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-md border border-card-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-4 sm:px-6">
        <h2 id={id} className="text-xl font-semibold">{title}</h2>
        {note ? <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">{note}</p> : null}
      </div>
      <dl className="divide-y divide-border">{children}</dl>
    </section>
  );
}

const WALL = 'Wall-clock time as recorded. Timezone not recorded.';

export function OrderDetailPage() {
  const orderId = useOrderIdParam();
  useDocumentTitle(orderId ? `Order ${orderId}` : 'Order');
  return <AccessGate>{(access) => <OrderDetail orderId={orderId} canEdit={canEditOrders(access)} />}</AccessGate>;
}

function OrderDetail({ orderId, canEdit }: { orderId: string | null; canEdit: boolean }) {
  const q = useOrder(orderId);
  const o = q.data;
  const imported = o ? isImportedOrder(o) : false;
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <BackToOrders />
      <PageHeader
        eyebrow="Zahra Foods / Orders"
        title={o?.customerName?.trim() ? `Order for ${o.customerName}` : orderId ? `Order ${orderId}` : 'Order'}
        description={o ? (imported ? 'Imported historical order. Read-only.' : 'Order entered in this application. Customer details are entered manually; record metadata is generated by the system.') : undefined}
      />
      {o && !q.isError ? (
        <>
          {canEdit && !imported ? (
            <Link href={`${orderHref(o.orderId)}/edit`} className={`inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90 ${focusRing}`} data-testid="link-edit-order">
              <Pencil aria-hidden="true" className="mr-2 h-4 w-4" /> Edit order
            </Link>
          ) : null}
          <Section id="order-fields" title="Order" note="Timezone not recorded">
            <Row label="Customer name"><Value v={o.customerName} /></Row>
            <Row label="Channel"><Value v={o.channel} /></Row>
            <Row label="Requested product"><Value v={o.requestedProduct} /></Row>
            <Row label="Requested quantity"><Quantity v={o.requestedQtyKg} /></Row>
            <Row label="Actual order received at" hint={`${imported ? 'Customer order arrival time from the historical record.' : 'Customer order arrival time entered by staff, not the creation time.'} ${WALL}`}><Recorded v={o.orderReceivedAt} /></Row>
            <Row label="Taken by" hint="Person who received the customer order, when recorded; separate from Created by."><Value v={o.takenBy} /></Row>
            <Row label="Original message">{o.messageText && o.messageText.trim() ? <p className="whitespace-pre-wrap">{o.messageText}</p> : <Value v={null} />}</Row>
          </Section>
          <Section id="order-system" title="Record and status" note="Read-only">
            <Row label="Order ID"><span className="font-mono" data-testid="text-order-id">{o.orderId}</span></Row>
            <Row label="Legacy order ID">{o.legacyOrderId !== null ? <span className="font-mono">{o.legacyOrderId}</span> : <Value v={null} />}</Row>
            <Row label="Origin"><span className="font-mono">{o.origin}</span></Row>
            <Row label="Source status"><Value v={o.sourceStatus} /></Row>
            <Row label="Workflow status"><span className="font-mono">{o.workflowStatus}</span></Row>
            <Row label="Logged at" hint={`${imported ? 'Logged time from the historical record.' : 'Time the database logged the new order, not when the customer order arrived.'} ${WALL}`}><Recorded v={o.loggedAt} /></Row>
            <Row label="Reconciliation status"><span className="font-mono">{o.reconciliationStatus}</span></Row>
            <Row label="Reconciled by"><Value v={o.reconciledBy} /></Row>
            <Row label="Reconciled at"><Recorded v={o.reconciledAt} /></Row>
            <Row label="Reconciliation notes">{o.reconciliationNotes && o.reconciliationNotes.trim() ? <p className="whitespace-pre-wrap">{o.reconciliationNotes}</p> : <Value v={null} />}</Row>
            <Row label="Created by" hint={imported ? 'Creator metadata as recorded for this historical record.' : 'Signed-in user recorded automatically when this order was created; not the optional Taken by name.'}><Value v={o.createdBy} /></Row>
            <Row label="Created at" hint="System-generated creation time for this application record, not the customer order arrival time. Read-only."><Recorded v={o.createdAt} /></Row>
            <Row label="Updated at"><Recorded v={o.updatedAt} /></Row>
            <Row label="Version"><span className="font-mono">{o.version}</span></Row>
          </Section>
        </>
      ) : (
        <OrderLoadState orderId={orderId} q={q} />
      )}
    </div>
  );
}

/* ---------- Edit ---------- */

export function OrderEditPage() {
  const orderId = useOrderIdParam();
  useDocumentTitle(orderId ? `Edit order ${orderId}` : 'Edit order');
  return <AccessGate>{(access) => <OrderEdit orderId={orderId} canEdit={canEditOrders(access)} />}</AccessGate>;
}

function OrderEdit({ orderId, canEdit }: { orderId: string | null; canEdit: boolean }) {
  const q = useOrder(orderId);
  const o = q.data;
  const denied = useRefreshAccessOnDenied(q.error, q.isError);

  let body: ReactNode;
  // A failed background read must not unmount a draft already being edited.
  // Confirmed authorization failures still hide protected data immediately.
  if (!o || denied) body = <OrderLoadState orderId={orderId} q={q} />;
  else if (!canEdit) body = <NotAllowed />;
  else if (isImportedOrder(o)) {
    body = (
      <Notice title="Imported orders are read-only" testId="status-order-imported">
        <p>This order came from the legacy import and cannot be edited here.</p>
        <Link href={orderHref(o.orderId)} className={linkCls}>View order</Link>
      </Notice>
    );
  } else {
    // Version is captured when the form loads; keyed remount only on explicit reload.
    body = <EditForm key={o.orderId} order={o} refetch={q.refetch} />;
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      {orderId ? (
        <Link href={orderHref(orderId)} className={linkCls} data-testid="link-back-order">
          <ChevronLeft aria-hidden="true" className="mr-1 h-4 w-4" /> Back to order
        </Link>
      ) : <BackToOrders />}
      <PageHeader eyebrow="Zahra Foods / Orders" title="Edit order" description="Sales staff manually record WhatsApp or phone order details here; managers and admins can also edit. No messages are imported automatically. Only order details can be changed. Original creation time, logged time and other record fields remain read-only." />
      {o && q.isError && !denied ? (
        <ErrorPanel testId="status-order-refresh-error" title="Could not refresh this order" err={q.error}
          onRetry={() => void q.refetch()}>
          <p>Your unsaved entries are still in the form. Retrying the read will not replace your draft.</p>
        </ErrorPanel>
      ) : null}
      {body}
    </div>
  );
}

function EditForm({ order, refetch }: { order: Order; refetch: ReturnType<typeof useOrder>['refetch'] }) {
  const update = useUpdateOrder();
  const after = useInvalidateOrders();
  const [, navigate] = useLocation();
  // Version captured once at load; changes only on explicit reload, never silently.
  const versionRef = useRef(order.version);
  return (
    <OrderForm
      initial={valuesFromOrder(order)}
      submitLabel="Save changes"
      cancelHref={orderHref(order.orderId)}
      onSave={async (data) => {
        const saved = await update.mutateAsync({ orderId: encodeURIComponent(order.orderId), data: { ...data, version: versionRef.current } });
        await after(saved);
        navigate(orderHref(saved.orderId));
        return saved;
      }}
      onReloadLatest={async () => {
        const r = await refetch();
        if (r.isError || !r.data) throw r.error ?? new Error('Could not reload the latest version');
        versionRef.current = r.data.version;
        return valuesFromOrder(r.data);
      }}
    />
  );
}
