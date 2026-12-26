import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { Button, Dialog, Panel, SavingNotice } from '../../components/ui';
import { isUntouched, newDraft, type Draft } from '../../domain/draft';
import { useDeletion } from '../../hooks/useDeletion';
import { draftLockName, withFreeLocks } from '../../services/locks';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function CreateTest() {
  const { drafts, now } = useServices();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setError(null);
    try {
      // Prázdný koncept, do kterého se nic nezadalo, se použije znovu.
      let draft = (await drafts.list()).find(isUntouched);
      if (!draft) {
        draft = newDraft(crypto.randomUUID(), now());
        await drafts.create(draft);
      }
      await navigate(`/vytvorit/${draft.id}`);
    } catch (e) {
      setError(text(e));
    }
  };

  return (
    <>
      <Button variant="primary" onClick={() => void create()}>
        Vytvořit test
      </Button>
      {error && (
        <p role="alert" className="text-sm font-semibold text-danger">
          {error}
        </p>
      )}
    </>
  );
}

/** Rozepsané testy: pokračovat nebo smazat. */
export function Drafts() {
  const { drafts, locks } = useServices();
  const [list, setList] = useState<Draft[]>([]);
  const [round, setRound] = useState(0);
  const [doomed, setDoomed] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deletion = useDeletion();

  useEffect(() => {
    let cancelled = false;
    drafts.list().then(
      (found) => !cancelled && setList(found),
      (e: unknown) => !cancelled && setError(text(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [drafts, round]);

  const remove = (draft: Draft) => {
    setDoomed(null);
    setError(null);
    return deletion.run(async (onWait) => {
      try {
        const free = await withFreeLocks(
          locks,
          [draftLockName(draft.id)],
          () => drafts.delete(draft.id),
          onWait,
        );
        if (!free)
          setError('Rozepsaný test je otevřený v jiné záložce. Zavřete ji a zkuste to znovu.');
        setRound((n) => n + 1);
      } catch (e) {
        setError(text(e));
      }
    });
  };

  if (list.length === 0 && !error) return null;
  return (
    <Panel title="Rozepsané testy" headingLevel={2}>
      {error && (
        <p role="alert" className="mb-3 text-sm font-semibold text-danger">
          {error}
        </p>
      )}
      <SavingNotice show={deletion.waiting} />
      <ul className="flex flex-col gap-2">
        {list.map((draft) => {
          const title = draft.title.trim() || 'Bez názvu';
          return (
            <li key={draft.id} className="flex flex-wrap items-center gap-3">
              <Link to={`/vytvorit/${draft.id}`} className="font-semibold underline">
                {title}
              </Link>
              <span className="text-sm text-muted">
                obrázků: {draft.files.length}, upraveno{' '}
                {new Date(draft.updatedAt).toLocaleString('cs-CZ')}
              </span>
              <Button
                size="sm"
                busy={deletion.busy}
                aria-label={`Smazat rozepsaný test ${title}`}
                onClick={() => setDoomed(draft)}
              >
                Smazat…
              </Button>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={doomed !== null}
        onClose={() => setDoomed(null)}
        title="Smazat rozepsaný test?"
        actions={
          <>
            <Button onClick={() => setDoomed(null)}>Ponechat</Button>
            <Button variant="danger" onClick={() => doomed && void remove(doomed)}>
              Smazat
            </Button>
          </>
        }
      >
        <p>Smažou se nahrané obrázky, nastavení i zadané odpovědi. Nejde to vrátit.</p>
      </Dialog>
    </Panel>
  );
}
