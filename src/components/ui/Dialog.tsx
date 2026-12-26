import { useEffect, useId, useRef, type ReactNode } from 'react';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
  /** Tlačítka v patičce (např. Potvrdit / Zrušit). */
  actions?: ReactNode;
}

/**
 * Modální dialog nad nativním <dialog>: prohlížeč zajišťuje focus trap, Escape
 * a vrácení fokusu na původní prvek.
 */
export function Dialog({ open, onClose, title, children, actions }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    // Klik na pozadí a Escape zavírají dialog; obojí je duplikováno klávesnicí (Escape / tlačítka).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-panel border border-border bg-surface p-0 text-fg backdrop:bg-black/60"
    >
      <div className="p-5">
        <h2 id={titleId} className="mb-3 text-lg font-bold tracking-tight">
          {title}
        </h2>
        {/* Obsah zavřeného dialogu do stránky nepatří. */}
        <div className="text-sm text-muted">{open && children}</div>
        {open && actions && <div className="mt-5 flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </dialog>
  );
}
