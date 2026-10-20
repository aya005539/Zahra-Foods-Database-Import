import { type ReactNode } from 'react';
import { Info } from 'lucide-react';

interface NoticeProps {
  title: string;
  children: ReactNode;
  testId?: string;
}

/** Neutral, non-alarming status notice. Uses role="status" for assistive tech. */
export function Notice({ title, children, testId }: NoticeProps) {
  return (
    <section
      role="status"
      aria-labelledby="notice-title"
      data-testid={testId}
      className="flex gap-4 rounded-md border border-card-border border-l-4 border-l-primary bg-card p-5 sm:p-6"
    >
      <Info aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
      <div>
        <h2 id="notice-title" className="text-lg font-semibold text-card-foreground">
          {title}
        </h2>
        <div className="mt-2 text-base leading-relaxed text-muted-foreground">
          {children}
        </div>
      </div>
    </section>
  );
}
