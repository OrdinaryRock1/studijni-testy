import { useState } from 'react';
import { useServices } from '../../app/services-context';
import { Button, Panel, SavingNotice } from '../../components/ui';
import { useDeletion } from '../../hooks/useDeletion';
import { useTheme } from '../../hooks/useTheme';
import { resetAll } from '../../services/deleteData';
import { ConfirmDelete } from './ConfirmDelete';

export function ResetPanel({ onDone }: { onDone: () => void }) {
  const services = useServices();
  const { syncFromStore } = useTheme();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deletion = useDeletion();

  const run = () => {
    setOpen(false);
    setError(null);
    setMessage(null);
    return deletion.run(async (onWait) => {
      try {
        await resetAll(services, onWait);
        await syncFromStore();
        setMessage('Všechna data jsou smazaná.');
        onDone();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });
  };

  return (
    <Panel title="Úplný reset">
      <p className="mb-3 text-sm text-muted">
        Smaže všechny pokusy včetně rozpracovaných, odpovědi, časy i nastavení. Testy v katalogu i
        rozepsané testy zůstanou. Jen historii dokončených pokusů smažete na stránce Výsledky.
      </p>
      <Button busy={deletion.busy} onClick={() => setOpen(true)}>
        Smazat všechna data…
      </Button>
      <SavingNotice show={deletion.waiting} />
      {message && (
        <p role="status" className="mt-3 text-sm font-semibold">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm font-semibold text-danger">
          {error}
        </p>
      )}
      <ConfirmDelete
        open={open}
        title="Smazat všechna data?"
        confirm="Smazat všechno"
        onClose={() => setOpen(false)}
        onConfirm={() => void run()}
      >
        Vrátit to jde jen ze zálohy, kterou jste si předtím stáhli.
      </ConfirmDelete>
    </Panel>
  );
}
