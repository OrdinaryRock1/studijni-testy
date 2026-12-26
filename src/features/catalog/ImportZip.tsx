import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { Button, Dialog } from '../../components/ui';
import { useCatalog } from '../../hooks/useCatalog';
import { useFileDrop } from '../../hooks/useFileDrop';
import { zipImportFor, type ReplaceAnswer, type ZipImportState } from '../../services/zipImport';
import { ZipReport } from './ZipReport';

/** Nahrání testů ze ZIPů: výběrem souborů nebo přetažením na stránku. */
export function ImportZip() {
  const services = useServices();
  const { reload } = useCatalog();
  const store = zipImportFor(services);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const input = useRef<HTMLInputElement>(null);
  const [forAll, setForAll] = useState(false);

  const add = (files: File[]) => void store.start(files, reload);
  const dragging = useFileDrop(add);
  // Krátká zpráva o jednom souboru po odchodu z katalogu zmizí; test mezitím mohl být smazaný.
  // Souhrn více souborů zůstává, dokud ho uživatel nezavře.
  useEffect(
    () => () => {
      if (store.getState().rows.length === 1) store.dismiss();
    },
    [store],
  );

  const { rows, running, question } = state;
  const many = rows.length > 1;
  const answer = (action: ReplaceAnswer['action']) => {
    setForAll(false);
    store.answer({ action, all: forAll });
  };
  const cancel = () => {
    setForAll(false);
    store.cancel();
  };

  return (
    <>
      <Button disabled={running} onClick={() => input.current?.click()}>
        Nahrát ZIP
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept=".zip,application/zip"
        aria-label="Soubor ZIP s testem"
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => {
          // Seznam je živý: zkopírovat dřív, než se pole vyprázdní.
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          add(files);
        }}
      />
      <span className="hidden text-sm text-muted pointer-fine:inline">
        ZIPů můžete vybrat víc najednou nebo je sem přetáhnout.
      </span>

      <div className="basis-full">
        {many ? <ZipReport state={state} store={store} /> : <SingleResult state={state} />}
      </div>

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center border-4 border-dashed border-accent bg-bg/85 p-6">
          <p className="text-center text-lg font-bold">
            {running ? 'Počkejte, až doběhne probíhající nahrávání.' : 'Pusťte ZIPy sem.'}
          </p>
        </div>
      )}

      <Dialog
        open={question !== null}
        onClose={() => {
          // Escape a klik mimo znamenají přeskočit jen tento soubor.
          setForAll(false);
          store.answer({ action: 'skip', all: false });
        }}
        title="Nahradit uložený test?"
        actions={
          <>
            {question && question.remaining > 0 && (
              <Button onClick={cancel}>Zrušit zbývající</Button>
            )}
            <Button onClick={() => answer('skip')}>Přeskočit</Button>
            <Button variant="primary" onClick={() => answer('replace')}>
              Nahradit
            </Button>
          </>
        }
      >
        {question && (
          <div className="break-words">
            {many && <p className="mb-2 font-semibold text-fg">{question.fileName}</p>}
            <p>
              Test se stejným ID ({question.id}) už v prohlížeči je
              {question.sameAs && <> (nahrál ho soubor {question.sameAs} z tohoto výběru)</>}.
              Nahradí ho „{question.title}“. Pokusy a výsledky zůstanou.
            </p>
            {question.remaining > 0 && (
              <label className="mt-3 flex min-h-11 items-center gap-2 text-fg">
                <input
                  type="checkbox"
                  className="size-5 shrink-0"
                  checked={forAll}
                  onChange={(e) => setForAll(e.target.checked)}
                />
                Použít volbu pro všechny další shody
              </label>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

/** Jeden soubor: jen krátká zpráva. */
function SingleResult({ state: { rows, running } }: { state: ZipImportState }) {
  // Výsledek až po skončení: dřív je „Nahrát ZIP“ vypnuté a další výběr by se nepřijal.
  const row = running ? undefined : rows[0];
  const stored = row && (row.status === 'saved' || row.status === 'replaced');
  return (
    <>
      <p role="status" className="text-sm font-semibold break-words empty:hidden">
        {running && 'Ověřuji a ukládám ZIP…'}
        {stored && (
          <>
            Test „{row.title}“ je uložený.{' '}
            <Link to={`/katalog/${row.id}`} className="text-accent-text underline">
              Otevřít test
            </Link>
          </>
        )}
        {row?.status === 'skipped' && <>Test „{row.title}“ zůstal beze změny. </>}
        {row?.status === 'skipped' && row.notes.join(' ')}
        {row?.status === 'not-run' && 'Nahrávání je zrušené, nic se neuložilo.'}
      </p>
      {row?.status === 'failed' && (
        <div role="alert" className="text-sm font-semibold break-words text-danger">
          <p>ZIP se nenahrál, nic se neuložilo.</p>
          <ul className="list-disc pl-5">
            {row.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
