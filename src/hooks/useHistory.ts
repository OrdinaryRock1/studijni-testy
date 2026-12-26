import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../app/services-context';
import { loadHistory, type History } from '../services/history';
import { useCatalog } from './useCatalog';

export type HistoryState =
  { status: 'loading' } | ({ status: 'ready' } & History) | { status: 'error'; message: string };

/** Dokončené pokusy s vyhodnocením; `reload` je načte znovu. Počká na katalog. */
export function useHistory() {
  const services = useServices();
  const { state: catalog } = useCatalog();
  const [state, setState] = useState<HistoryState>({ status: 'loading' });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (catalog.status === 'loading') return;
    let cancelled = false;
    // Bez katalogu jde ukázat aspoň seznam a dřív uložené výsledky.
    loadHistory(services, catalog.status === 'ready' ? catalog.items : []).then(
      (history) => {
        if (!cancelled) setState({ status: 'ready', ...history });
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
  }, [services, catalog, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { state, reload };
}
