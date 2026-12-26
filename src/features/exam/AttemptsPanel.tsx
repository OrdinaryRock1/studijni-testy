import { EmptyState, ErrorState, LoadingState } from '../../components/ui';
import type { Attempt } from '../../domain/attempt';
import { useAttempts } from '../../hooks/useAttempts';
import { AttemptItems } from './AttemptItems';

/** Načte uložené pokusy, vybere z nich a ukáže i chybu nebo poškozené záznamy. */
export function AttemptsPanel({
  filter,
  empty,
  description,
}: {
  filter: (attempt: Attempt) => boolean;
  empty: string;
  description: string;
}) {
  const { state, reload } = useAttempts();
  if (state.status === 'loading') return <LoadingState label="Načítám pokusy…" />;
  if (state.status === 'error')
    return (
      <ErrorState
        title="Pokusy se nepodařilo načíst"
        description={state.message}
        onRetry={reload}
      />
    );
  const attempts = state.attempts.filter(filter);
  return (
    <>
      {state.invalid > 0 && (
        <p role="alert" className="mb-3 text-sm font-semibold text-danger">
          Některé uložené pokusy jsou poškozené a nejdou zobrazit ({state.invalid}). Zůstaly v
          úložišti beze změny.
        </p>
      )}
      {attempts.length === 0 ? (
        <EmptyState title={empty} description={description} />
      ) : (
        <AttemptItems attempts={attempts} onChange={reload} />
      )}
    </>
  );
}
