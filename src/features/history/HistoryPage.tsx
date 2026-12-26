import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { PageContainer } from '../../components/layout/PageContainer';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Panel,
  SavingNotice,
} from '../../components/ui';
import type { AttemptMode } from '../../domain/attempt';
import { formatThirds } from '../../domain/evaluation';
import { useDeletion } from '../../hooks/useDeletion';
import { useHistory } from '../../hooks/useHistory';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatDateTime, formatPercent } from '../../lib/format';
import { clearHistory, deleteAttempt } from '../../services/deleteData';
import type { HistoryEntry } from '../../services/history';
import { BackupReminder } from '../backup/BackupReminder';
import { ConfirmDelete } from './ConfirmDelete';
import { MODE_LABELS } from './labels';

export function HistoryPage() {
  usePageTitle('Výsledky');
  return (
    <PageContainer title="Výsledky">
      <BackupReminder />
      <HistoryPanel />
    </PageContainer>
  );
}

function HistoryPanel() {
  const services = useServices();
  const { state, reload } = useHistory();
  const [test, setTest] = useState('');
  const [mode, setMode] = useState('');
  const [deleting, setDeleting] = useState<HistoryEntry | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deletion = useDeletion();

  if (state.status === 'loading') return <LoadingState label="Načítám historii…" />;
  if (state.status === 'error')
    return (
      <ErrorState
        title="Historii se nepodařilo načíst"
        description={state.message}
        onRetry={reload}
      />
    );

  const { entries } = state;
  // Výběr otázek patří ke každému testu, ze kterého nějakou obsahuje.
  const tests = new Map(entries.flatMap((e) => e.questions.map((q) => [q.testId, q.testTitle])));
  const modes = new Set(entries.map((e) => e.attempt.mode));
  const shown = entries.filter(
    (e) =>
      (!test || e.questions.some((q) => q.testId === test)) && (!mode || e.attempt.mode === mode),
  );
  const finishedOrAbandoned = state.attempts.some((a) => a.status !== 'in_progress');

  const remove = () => {
    const target = deleting!;
    setDeleting(null);
    setError(null);
    return deletion.run(async (onWait) => {
      try {
        if (target === 'all') await clearHistory(services, onWait);
        else await deleteAttempt(services, target.attempt.id, onWait);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      reload();
    });
  };

  return (
    <Panel title="Historie pokusů">
      {state.invalid > 0 && (
        <p role="alert" className="mb-3 text-sm font-semibold text-danger">
          Některé uložené pokusy jsou poškozené a nejdou zobrazit ({state.invalid}). Zůstaly v
          úložišti beze změny.
        </p>
      )}
      {error && (
        <p role="alert" className="mb-3 text-sm font-semibold text-danger">
          {error}
        </p>
      )}
      <SavingNotice show={deletion.waiting} />
      {entries.length === 0 ? (
        <EmptyState
          title="Zatím žádný odevzdaný pokus"
          description="Odevzdané pokusy se ukládají jen v tomto prohlížeči."
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-3">
            <Filter label="Test" all="Všechny testy" value={test} onChange={setTest}>
              {[...tests].map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Filter>
            <Filter label="Režim" all="Všechny režimy" value={mode} onChange={setMode}>
              {(Object.keys(MODE_LABELS) as AttemptMode[])
                .filter((m) => modes.has(m))
                .map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
            </Filter>
          </div>
          {shown.length === 0 ? (
            <EmptyState title="Filtru neodpovídá žádný pokus" />
          ) : (
            <ul className="flex flex-col gap-3">
              {shown.map((e) => (
                <Row
                  key={e.attempt.id}
                  entry={e}
                  busy={deletion.busy}
                  onDelete={() => setDeleting(e)}
                />
              ))}
            </ul>
          )}
        </>
      )}
      {finishedOrAbandoned && (
        <div className="mt-5 border-t border-border pt-4">
          <Button busy={deletion.busy} onClick={() => setDeleting('all')}>
            Smazat celou historii…
          </Button>
        </div>
      )}
      <ConfirmDelete
        open={deleting !== null}
        title={deleting === 'all' ? 'Smazat celou historii?' : 'Smazat tento pokus?'}
        confirm="Smazat"
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
      >
        {deleting === 'all'
          ? 'Smažou se všechny dokončené a zahozené pokusy včetně odpovědí a časů. Rozpracované pokusy a nastavení zůstanou. Vrátit to jde jen ze zálohy.'
          : deleting &&
            `${deleting.attempt.testTitle}, ${formatDateTime(deleting.finishedAt)}. Smaže se s odpověďmi a časy; vrátit to jde jen ze zálohy.`}
      </ConfirmDelete>
    </Panel>
  );
}

function Filter({
  label,
  all,
  value,
  onChange,
  children,
}: {
  label: string;
  all: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-0 max-w-full">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 max-w-full rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-fg"
      >
        <option value="">{all}</option>
        {children}
      </select>
    </div>
  );
}

function Row({
  entry,
  busy,
  onDelete,
}: {
  entry: HistoryEntry;
  busy: boolean;
  onDelete: () => void;
}) {
  const { attempt, points, score, note } = entry;
  const part =
    attempt.mode === 'full_test' || attempt.mode === 'random_practice'
      ? ''
      : attempt.mode === 'wrong_answers'
        ? ''
        : ` · ${attempt.sections[0]!.title}`;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
      <div className="min-w-0">
        <p className="font-bold break-words">{attempt.testTitle}</p>
        <p className="text-sm text-muted">
          {MODE_LABELS[attempt.mode]}
          {part} · {formatDateTime(entry.finishedAt)}
        </p>
        {entry.outdated && (
          <p className="text-xs font-semibold text-warning-fg">Starší verze obsahu testu</p>
        )}
        {note && <p className="text-xs text-muted">{note}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <dl className="flex gap-4 text-sm">
          <div>
            <dt className="text-xs text-muted">Body</dt>
            <dd className="font-bold tabular-nums">
              {points
                ? `${formatThirds(points.thirds)}${points.max === null ? '' : ` z ${formatThirds(points.max)}`}`
                : '–'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Správně</dt>
            <dd className="font-bold tabular-nums">
              {score ? formatPercent((100 * score.correct) / score.total) : '–'}
            </dd>
          </div>
        </dl>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            busy={busy}
            aria-label={`Smazat pokus ${attempt.testTitle}, ${formatDateTime(entry.finishedAt)}`}
            onClick={onDelete}
          >
            Smazat
          </Button>
          <Link
            to={`/pokus/${attempt.id}`}
            className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-on-primary hover:opacity-90"
          >
            Rozbor
          </Link>
        </div>
      </div>
    </li>
  );
}
