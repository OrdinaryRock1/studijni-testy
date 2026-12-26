import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CatalogLoadError, loadCatalog } from '../data/catalog/loadCatalog';
import type { CatalogItem } from '../domain/catalogItem';
import { CatalogContext, type CatalogState } from './catalog-context';
import { useServices } from './services-context';

export function CatalogProvider({
  children,
  load: custom,
}: {
  children: ReactNode;
  /** Vyměnitelný načítač (testy). Musí mít stabilní identitu, jinak se načítá znovu. */
  load?: () => Promise<CatalogItem[]>;
}) {
  const { content } = useServices();
  const fromStore = useCallback(() => loadCatalog(content), [content]);
  const load = custom ?? fromStore;
  const [state, setState] = useState<CatalogState>({ status: 'loading' });
  // Jen nejnovější načtení smí zapsat stav.
  const latest = useRef(0);

  /** Načte katalog znovu; dřív načtené testy zůstanou zobrazené, dokud nejsou nové. */
  const reload = useCallback(async () => {
    const round = ++latest.current;
    let next: CatalogState;
    try {
      next = { status: 'ready', items: await load() };
    } catch (error) {
      next =
        error instanceof CatalogLoadError
          ? { status: 'error', message: error.message, details: error.details }
          : {
              status: 'error',
              message: 'Katalog se nepodařilo načíst.',
              details: [error instanceof Error ? error.message : String(error)],
            };
    }
    if (round === latest.current) setState(next);
  }, [load]);

  useEffect(() => {
    void reload();
  }, [reload]);
  const value = useMemo(() => ({ state, reload }), [state, reload]);
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}
