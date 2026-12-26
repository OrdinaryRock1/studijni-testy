import type { PickedQuestion } from './attempt';
import type { ValidCatalogItem } from './catalogItem';
import { questionKey } from './statistics';
import { flattenQuestions, groupsOf } from './testDefinition';
import type { HistoryEntry } from '../services/history';

/** Otázka z katalogu, kterou jde zařadit do procvičování. */
export interface PoolQuestion extends PickedQuestion {
  type: string | null;
}

/** Všechny otázky spustitelných testů v pořadí testů a čísel. */
export function questionPool(items: readonly ValidCatalogItem[]): PoolQuestion[] {
  return items
    .filter((i) => i.status === 'ready')
    .flatMap(({ test }) => {
      const sections = new Map(test.sections.map((s) => [s.id, s.title]));
      return flattenQuestions(test).map(({ sectionId, question }) => ({
        type: question.topicId,
        groups: groupsOf(question),
        source: {
          testId: test.id,
          testContentVersion: test.contentVersion,
          testTitle: test.title,
          sectionId,
          sectionTitle: sections.get(sectionId)!,
          questionId: question.id,
          number: question.order,
        },
      }));
    });
}

/**
 * Chybné: poslední známý výsledek (správně/špatně) je špatně, takže pozdější správná odpověď
 * otázku odstraní, ale pozdější vynechání ne. Nezodpovězené: nikdy zodpovězené celé.
 */
export function knownMistakes(entries: readonly HistoryEntry[]) {
  const answered = new Map<string, boolean>();
  const skipped = new Set<string>();
  for (const e of [...entries].sort((a, b) => a.finishedAt - b.finishedAt))
    for (const q of e.questions) {
      if (q.superseded) continue;
      const key = `${questionKey(q)}@${q.testContentVersion}`;
      if (q.outcome === 'correct' || q.outcome === 'wrong')
        answered.set(key, q.outcome === 'wrong');
      else if (q.outcome !== null) skipped.add(key);
    }
  return {
    wrong: new Set([...answered].filter(([, wrong]) => wrong).map(([key]) => key)),
    unanswered: new Set([...skipped].filter((key) => !answered.has(key))),
  };
}

export const poolKey = (q: PoolQuestion): string =>
  `${questionKey(q.source)}@${q.source.testContentVersion}`;

export function mistakeQuestions(
  pool: readonly PoolQuestion[],
  entries: readonly HistoryEntry[],
  includeUnanswered: boolean,
): PoolQuestion[] {
  const { wrong, unanswered } = knownMistakes(entries);
  return pool.filter(
    (q) => wrong.has(poolKey(q)) || (includeUnanswered && unanswered.has(poolKey(q))),
  );
}

/** Filtr náhodného výběru. Prázdná množina = bez omezení; `''` v typech = otázky bez typu. */
export function filterPool(
  pool: readonly PoolQuestion[],
  sections: ReadonlySet<string>,
  types: ReadonlySet<string>,
): PoolQuestion[] {
  return pool.filter(
    (q) =>
      (sections.size === 0 || sections.has(q.source.sectionId)) &&
      (types.size === 0 || types.has(q.type ?? '')),
  );
}

/** Náhodně vybere `count` otázek a vrátí je v původním pořadí testů a čísel. */
export function sample<T>(pool: readonly T[], count: number, random: () => number): T[] {
  const indexes = pool.map((_, i) => i);
  const take = Math.max(0, Math.min(count, pool.length));
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(random() * (indexes.length - i));
    [indexes[i], indexes[j]] = [indexes[j]!, indexes[i]!];
  }
  return indexes
    .slice(0, take)
    .sort((a, b) => a - b)
    .map((i) => pool[i]!);
}
