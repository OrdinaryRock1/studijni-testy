import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { SAVING_TEXT } from '../../services/locks';
import { Button } from './Button';

interface StateShellProps {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  role?: 'status' | 'alert';
}

function StateShell({ title, description, action, className, role }: StateShellProps) {
  return (
    <div
      role={role}
      className={cn(
        'flex flex-col items-center gap-2 rounded-panel border border-dashed border-border px-6 py-10 text-center',
        className,
      )}
    >
      <p className="text-base font-bold">{title}</p>
      {description && <p className="max-w-prose text-sm text-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Prázdný stav. Chybějící data se nikdy nezobrazují jako nula. */
export function EmptyState(props: Omit<StateShellProps, 'role'>) {
  return <StateShell {...props} />;
}

export interface ErrorStateProps {
  title?: string;
  description?: ReactNode;
  onRetry?: () => void;
}

export function ErrorState({ title = 'Něco se nepovedlo', description, onRetry }: ErrorStateProps) {
  return (
    <StateShell
      role="alert"
      title={title}
      description={description}
      className="border-danger"
      action={onRetry && <Button onClick={onRetry}>Zkusit znovu</Button>}
    />
  );
}

/** V DOM zůstává i prázdný, aby čtečka obrazovky vložený text ohlásila. */
export function SavingNotice({ show }: { show: boolean }) {
  return (
    <p role="status" className={cn(show && 'my-3 text-sm font-semibold')}>
      {show ? SAVING_TEXT : ''}
    </p>
  );
}

export function LoadingState({ label = 'Načítání…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 px-6 py-10 text-muted">
      <span
        aria-hidden="true"
        className="size-5 animate-spin rounded-full border-2 border-border border-t-accent-text motion-reduce:animate-none"
      />
      <span className="text-sm">{label}</span>
    </div>
  );
}
