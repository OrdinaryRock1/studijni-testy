import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Panel, type BadgeTone } from '../../components/ui';
import type { ZipImport, ZipImportState, ZipRow, ZipStatus } from '../../services/zipImport';

const LABELS: Record<ZipStatus, [string, BadgeTone]> = {
  waiting: ['čeká', 'neutral'],
  working: ['nahrává se', 'warning'],
  saved: ['nahráno', 'accent'],
  replaced: ['nahrazeno', 'accent'],
  skipped: ['přeskočeno', 'warning'],
  failed: ['chyba', 'danger'],
  'not-run': ['nenahráno', 'neutral'],
};

/** Po programovém přesunu Firefox obrys sám nenakreslí. */
const show = (el: HTMLElement | null) => el?.focus({ focusVisible: true } as FocusOptions);

function totals(rows: readonly ZipRow[]): string {
  const count = (status: ZipStatus) => rows.filter((r) => r.status === status).length;
  const notRun = count('not-run');
  return [
    `Nahráno: ${count('saved')}`,
    `Nahrazeno: ${count('replaced')}`,
    `Přeskočeno: ${count('skipped')}`,
    `Chyba: ${count('failed')}`,
    ...(notRun ? [`Nenahráno: ${notRun}`] : []),
  ].join(' · ');
}

/** Průběh a souhrn nahrávání více souborů. */
export function ZipReport({ state, store }: { state: ZipImportState; store: ZipImport }) {
  const { rows, running, current, full, cancelled } = state;
  const heading = useRef<HTMLHeadingElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const wasRunning = useRef(false);

  // Tlačítko „Nahrát ZIP“ se vypne a „Zrušit zbývající“ zmizí; fokus nesmí spadnout na stránku.
  // Layout efekt, aby to stihl dřív než obecná záchrana fokusu.
  useLayoutEffect(() => {
    if (running === wasRunning.current) return;
    wasRunning.current = running;
    if (running) show(stop.current);
    else if (document.activeElement === document.body) show(heading.current);
  }, [running]);

  const missing = rows.filter((r) => r.status === 'failed' || r.status === 'not-run');
  return (
    <Panel>
      <h2 ref={heading} tabIndex={-1} className="mb-2 w-fit text-lg font-bold">
        {running ? 'Nahrávání ZIPů' : 'Souhrn nahrávání'}
      </h2>
      <p role="status" className="text-sm font-semibold">
        {running ? `Nahrávám ${current} z ${rows.length}` : totals(rows)}
      </p>
      {running && (
        <progress
          aria-label="Zpracované soubory"
          className="mt-2 w-full accent-accent"
          value={current - 1}
          max={rows.length}
        />
      )}
      {full && !running && (
        <p role="alert" className="mt-2 text-sm font-semibold break-words text-danger">
          V prohlížeči došlo místo. Uložené testy zůstaly. Nenahrálo se:{' '}
          {missing.map((r) => r.name).join(', ')}.
        </p>
      )}
      {cancelled && !running && rows.some((r) => r.status === 'not-run') && (
        <p className="mt-2 text-sm text-muted">Zbývající soubory jste zrušili.</p>
      )}
      <ul aria-label="Soubory ZIP" className="mt-3 flex flex-col gap-2">
        {rows.map((row, index) => (
          <li
            // Názvy se můžou opakovat; pořadí se během nahrávání nemění.
            key={index}
            className="rounded-lg border border-border p-3 text-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="min-w-0 font-semibold break-all">{row.name}</span>
              <Badge tone={LABELS[row.status][1]}>{LABELS[row.status][0]}</Badge>
            </div>
            {row.title && (
              <p className="break-words text-muted">
                {row.status === 'saved' || row.status === 'replaced' ? (
                  <Link to={`/katalog/${row.id}`} className="text-accent-text underline">
                    {row.title}
                  </Link>
                ) : (
                  row.title
                )}
              </p>
            )}
            {row.notes.length > 0 && (
              <ul
                className={`mt-1 break-words ${row.status === 'failed' ? 'font-semibold text-danger' : 'text-muted'}`}
              >
                {row.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-end">
        {running ? (
          // Různé klíče: jinak by fokus přeskočil na „Zavřít souhrn“ a druhý Enter by ho zavřel.
          <Button key="stop" ref={stop} disabled={cancelled} onClick={() => store.cancel()}>
            Zrušit zbývající
          </Button>
        ) : (
          <Button key="close" onClick={() => store.dismiss()}>
            Zavřít souhrn
          </Button>
        )}
      </div>
    </Panel>
  );
}
