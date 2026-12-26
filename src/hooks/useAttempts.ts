import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../app/services-context';
import type { AttemptList } from '../data/db/repository';
import { settleExpired } from '../domain/attempt';

export type AttemptsState =
  | { status: 'loading' }
  | ({ status: 'ready' } & AttemptList)
  | { status: 'error'; message: string };

/** Seznam uložených pokusů; `reload` ho načte znovu. */
export function useAttempts() {
  const { repository, now } = useServices();
  const [state, setState] = useState<AttemptsState>({ status: 'loading' });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let cancelled = false;
    repository.listAttempts().then(
      (list) => {
        if (cancelled) return;
        // Prošlý pokus se ukáže jako uzavřený. Zapíše to až jeho otevření pod zámkem, aby seznam
        // nezasahoval do pokusu otevřeného v jiné záložce.
        const attempts = list.attempts.map((a) => settleExpired(a, now()));
        setState({ status: 'ready', ...list, attempts });
      },
      (error: unknown) => {
        if (!cancelled)
          setState({
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [repository, now, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { state, reload };
}
