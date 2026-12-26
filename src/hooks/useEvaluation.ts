import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../app/services-context';
import type { Attempt, QuestionResponse } from '../domain/attempt';
import type { ValidCatalogItem } from '../domain/catalogItem';
import { evaluateFinished, type FinishedEvaluation } from '../services/evaluateFinished';

/** Vyhodnocení odevzdaného pokusu; `null` = počítá se. Výsledek k jiným vstupům se neukáže. */
export function useEvaluation(
  attempt: Attempt,
  responses: ReadonlyMap<string, QuestionResponse>,
  item: ValidCatalogItem | null,
  catalog: readonly ValidCatalogItem[],
) {
  const services = useServices();
  const [round, setRound] = useState(0);
  const [done, setDone] = useState<{ round: number; value: FinishedEvaluation } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void evaluateFinished(services, attempt, responses, item, catalog).then((value) => {
      if (!cancelled) setDone({ round, value });
    });
    return () => {
      cancelled = true;
    };
  }, [services, attempt, responses, item, catalog, round]);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  return { evaluation: done?.round === round ? done.value : null, retry };
}
