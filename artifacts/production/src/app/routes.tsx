import { type ReactNode } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { ProductionPage } from '@/features/production/production-page';
import { BatchListPage } from '@/features/batches/batch-list-page';
import { BatchDetailPage } from '@/features/batches/batch-detail-page';
import { TraceabilityPage } from '@/features/traceability/traceability-page';
import { AccessPage } from '@/features/access/access-page';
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
        <Route path="/production/batches/:batchId" component={BatchDetailPage} />
        <Route path="/traceability" component={TraceabilityPage} />
        <Route path="/access" component={AccessPage} />
        <Route component={NotFoundPage} />
      </Switch>
    </RoutedErrorBoundary>
  );
}
