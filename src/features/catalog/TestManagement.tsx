import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { Button, Dialog, Panel, SavingNotice } from '../../components/ui';
import { useCatalog } from '../../hooks/useCatalog';
import { useDeletion } from '../../hooks/useDeletion';
import { changeTest, exportTest, runningAttempt } from '../../services/tests';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Export testu do ZIPu a jeho smazání. */
export function TestManagement({
  testId,
  title,
  exportable = true,
}: {
  testId: string;
  title: string;
  exportable?: boolean;
}) {
  const services = useServices();
  const { reload } = useCatalog();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState<{ running: boolean } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deletion = useDeletion();

  const run = async (job: () => Promise<void>) => {
    setError(null);
    setMessage(null);
    try {
      await job();
    } catch (e) {
      setError(text(e));
    }
  };

  const remove = () => {
    setConfirm(null);
    return deletion.run((onWait) =>
      run(async () => {
        await changeTest(services, testId, () => services.content.deleteTest(testId), onWait);
        await reload();
        await navigate('/katalog');
      }),
    );
  };

  return (
    <Panel title="Správa testu" headingLevel={2}>
      <p className="mb-3 text-sm text-muted">
        Test je uložený jen v tomto prohlížeči. Exportem do ZIPu si ho zazálohujete; soubor obsahuje
        i správné odpovědi.
      </p>
      <div className="flex flex-wrap gap-2">
        {exportable && (
          <Button
            onClick={() =>
              void run(async () =>
                setMessage(`Stažen soubor ${await exportTest(services, testId)}.`),
              )
            }
          >
            Exportovat do ZIPu
          </Button>
        )}
        <Button
          busy={deletion.busy}
          onClick={() =>
            void run(async () =>
              setConfirm({ running: (await runningAttempt(services, testId)) !== null }),
            )
          }
        >
          Smazat test…
        </Button>
      </div>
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
      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title="Smazat test?"
        actions={
          <>
            <Button onClick={() => setConfirm(null)}>Ponechat</Button>
            <Button variant="danger" onClick={() => void remove()}>
              Smazat
            </Button>
          </>
        }
      >
        <p>
          „{title}“ se smaže z tohoto prohlížeče včetně otázek a klíče. Vrátit ho jde jen nahráním
          ZIPu. Pokusy a výsledky zůstanou.
        </p>
        {confirm?.running && (
          <p className="mt-2 font-semibold text-fg">
            Test má rozpracovaný pokus; po smazání v něm nepůjde pokračovat.
          </p>
        )}
      </Dialog>
    </Panel>
  );
}
