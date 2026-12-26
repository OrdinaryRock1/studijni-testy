import type { ComponentProps } from 'react';
import { cn } from '../../lib/cn';

/** `onAccent*` jsou určené pro tlačítka na zeleném akcentním pásu. */
export type ButtonVariant =
  'primary' | 'secondary' | 'ghost' | 'danger' | 'onAccent' | 'onAccentOutline';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Kliknutí se ignoruje, ale tlačítko si na rozdíl od `disabled` ponechá fokus. */
  busy?: boolean;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary border-transparent hover:opacity-90',
  secondary: 'bg-surface text-fg border-border hover:bg-surface-muted',
  ghost: 'bg-transparent text-fg border-transparent hover:bg-surface-muted',
  danger: 'bg-danger text-on-danger border-transparent hover:opacity-90',
  onAccent: 'bg-on-accent text-accent border-transparent hover:opacity-90',
  onAccentOutline: 'bg-transparent text-on-accent border-on-accent hover:bg-on-accent/10',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-9 px-3 text-sm',
  md: 'min-h-11 px-4 text-sm',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  className,
  busy = false,
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border font-semibold',
        'transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onClick}
      {...rest}
    />
  );
}
