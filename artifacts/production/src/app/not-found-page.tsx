import { Link } from 'wouter';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/shared/ui/page-header';
import { useDocumentTitle } from '@/shared/ui/use-document-title';

export function NotFoundPage() {
  useDocumentTitle('Page not found');

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <PageHeader
        eyebrow="Error 404"
        title="Page not found"
        description="The page you were looking for does not exist in this workspace."
      />
      <Link
        href="/production"
        data-testid="link-return-production"
        className="inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-5 text-base font-semibold text-primary-foreground hover:bg-primary/90"
      >
        <ArrowLeft aria-hidden="true" className="h-5 w-5" />
        Return to Production
      </Link>
    </div>
  );
}
