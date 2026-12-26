import { useState, type InputHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export const inputClass =
  'min-h-11 rounded-lg border border-border bg-surface px-3 text-sm font-normal text-fg';

export function Field({
  label,
  className,
  ...rest
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cn('flex flex-col gap-1 text-sm font-semibold', className)}>
      {label}
      <input className={inputClass} {...rest} />
    </label>
  );
}

/** Číslo, které se použije až po opuštění pole nebo Enterem (psaní otázky nepřeskupuje). */
export function NumberField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number | null;
  onCommit: (value: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const number = /^\s*\d{1,3}\s*$/.test(text) ? Number(text) : 0;
    setText(null);
    onCommit(number > 0 ? number : null);
  };
  return (
    <Field
      label={label}
      className="w-24"
      inputMode="numeric"
      value={text ?? value ?? ''}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}
