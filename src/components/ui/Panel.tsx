import type { ElementType, HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  /** Úroveň nadpisu, aby šla zachovat sémantická hierarchie stránky. */
  headingLevel?: 2 | 3 | 4;
  /** Čárkovaný okraj pro místa, kam se obsah teprve doplní. */
  dashed?: boolean;
  actions?: ReactNode;
}

export function Panel({
  title,
  headingLevel = 2,
  dashed = false,
  actions,
  className,
  children,
  ...rest
}: PanelProps) {
  const Heading = `h${headingLevel}` as ElementType;
  return (
    <section
      className={cn(
        'rounded-panel border bg-surface p-5 text-fg',
        dashed ? 'border-dashed border-border' : 'border-border',
        className,
      )}
      {...rest}
    >
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <Heading className="text-lg font-bold tracking-tight">{title}</Heading>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
