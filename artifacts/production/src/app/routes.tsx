import { type ReactNode } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { ProductionPage } from '@/features/production/production-page';
import { BatchListPage } from '@/features/batches/batch-list-page';
import { BatchNewPage } from '@/features/batches/batch-new-page';
import { BatchDetailPage } from '@/features/batches/batch-detail-page';
import { OrderListPage } from '@/features/orders/order-list-page';
import { TraceabilityPage } from '@/features/traceability/traceability-page';
import { OrderDetailPage, OrderEditPage, OrderNewPage } from '@/features/orders/order-pages';
import { AccessPage } from '@/features/access/access-page';
import { FinishedLotsPage } from '@/features/finished-lots/finished-lots-page';
import { RawMaterialsPage, RawSuppliersPage, RawMaterialDetailPage } from '@/features/raw-materials/raw-pages';
import { NotFoundPage } from './not-found-page';

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

export function AppRoutes() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={ProductionPage} />
        <Route path="/production" component={ProductionPage} />
        <Route path="/production/batches" component={BatchListPage} />
        <Route path="/production/batches/new" component={BatchNewPage} />
        <Route path="/production/batches/:batchId/view" component={BatchDetailPage} />
        <Route path="/production/batches/:batchId" component={BatchDetailPage} />
        <Route path="/orders" component={OrderListPage} />
        <Route path="/finished-lots" component={FinishedLotsPage} />
        <Route path="/traceability" component={TraceabilityPage} />
        <Route path="/orders/new" component={OrderNewPage} />
        <Route path="/orders/:orderId/edit" component={OrderEditPage} />
        <Route path="/orders/:orderId" component={OrderDetailPage} />
        <Route path="/raw-materials" component={RawMaterialsPage} />
        <Route path="/raw-materials/suppliers" component={RawSuppliersPage} />
        <Route path="/raw-materials/detail" component={RawMaterialDetailPage} />
        <Route path="/access" component={AccessPage} />
        <Route component={NotFoundPage} />
      </Switch>
    </RoutedErrorBoundary>
  );
}
