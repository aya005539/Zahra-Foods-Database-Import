import { type ReactNode } from 'react';

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
}

/** Page-level heading block. Renders the single h1 for a page. */
export function PageHeader({ eyebrow, title, description }: PageHeaderProps) {
  return (
    <header className="border-b-2 border-foreground/80 pb-6">
      {eyebrow ? (
        <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
          {eyebrow}
        </p>
      ) : null}
      <h1
        id="page-title"
        data-testid="text-page-title"
        className="mt-2 text-3xl font-semibold leading-tight tracking-tight text-foreground sm:text-4xl"
      >
        {title}
      </h1>
      {description ? (
        <div className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
          {description}
        </div>
      ) : null}
    </header>
  );
}
