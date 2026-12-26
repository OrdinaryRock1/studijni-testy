import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { Button, Dialog, SavingNotice } from '../../components/ui';
import { activeSection, isSelectionMode, waitingSection, type Attempt } from '../../domain/attempt';
import { useDeletion } from '../../hooks/useDeletion';
import { MODE_LABELS } from '../history/labels';
import { attemptLockName, withFreeLocks } from '../../services/locks';

const date = new Intl.DateTimeFormat('cs', { dateStyle: 'medium', timeStyle: 'short' });

/** Seznam uložených pokusů. Rozpracovaný jde otevřít nebo zahodit, dokončený jen otevřít. */
export function AttemptItems({
  attempts,
  onChange,
}: {
  attempts: readonly Attempt[];
  onChange: () => void;
}) {
  const { repository, locks, now } = useServices();
  const [discarding, setDiscarding] = useState<Attempt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deletion = useDeletion();

  const discard = (attempt: Attempt) => {
    setDiscarding(null);
    setError(null);
    return deletion.run(async (onWait) => {
      try {
        const free = await withFreeLocks(
          locks,
          [attemptLockName(attempt.id)],
          () => repository.abandonAttempt(attempt.id, now()),
          onWait,
        );
        if (!free) setError('Pokus je otevřený v jiné záložce, proto nejde zahodit.');
        onChange();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    });
  };

  return (
    <>
      {error && (
        <p role="alert" className="mb-3 text-sm font-semibold text-danger">
          {error}
        </p>
      )}
      <SavingNotice show={deletion.waiting} />
      <ul className="flex flex-col gap-3">
        {attempts.map((a) => {
          const running = a.status === 'in_progress';
          const section = activeSection(a) ?? waitingSection(a) ?? a.sections[0]!;
          return (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div>
                <p className="font-bold">{a.testTitle}</p>
                <p className="text-sm text-muted">
                  {MODE_LABELS[a.mode]}
                  {(running || a.mode !== 'full_test') &&
                    !isSelectionMode(a.mode) &&
                    ` · ${section.title}`}
                  {running && !activeSection(a) && ' (čeká na spuštění)'} · zahájeno{' '}
                  {date.format(a.startedAt)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {running && (
                  <Button variant="ghost" busy={deletion.busy} onClick={() => setDiscarding(a)}>
                    Zahodit
                  </Button>
                )}
                <Link
                  to={`/pokus/${a.id}`}
                  className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary hover:opacity-90"
                >
                  {running ? 'Pokračovat' : 'Zobrazit'}
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={discarding !== null}
        onClose={() => setDiscarding(null)}
        title="Zahodit rozpracovaný pokus?"
        actions={
          <>
            <Button onClick={() => setDiscarding(null)}>Ponechat</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (discarding) void discard(discarding);
              }}
            >
              Zahodit
            </Button>
          </>
        }
      >
        V pokusu už nepůjde pokračovat.
      </Dialog>
    </>
  );
}
