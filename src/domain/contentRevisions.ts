/**
 * Záznam o vydáních obsahu: které otázky se mezi starou a novou verzí testu změnily. Ostatní mají
 * stejný obrázek i klíč, takže starší pokusy se u nich dál počítají. Žije v aplikaci, ne v
 * `test.json`. Po další publikaci testu je potřeba záznam doplnit, jinak starší verze neplatí.
 */
export interface ContentRevision {
  testId: string;
  from: string;
  to: string;
  changed: readonly string[];
}

export const CONTENT_REVISIONS: readonly ContentRevision[] = [
  // Verze obsahu z dřívější aplikace, kvůli pokusům z obnovené zálohy.
  {
    testId: 'osp-2025-01-leden',
    from: '50d62419ee54552c',
    to: '92165e96175632d9',
    changed: ['q-39'],
  },
];

/** Platí odpověď daná u verze `answered` i pro tutéž otázku ve verzi `current`? */
export function isSameQuestion(
  testId: string,
  answered: string,
  current: string,
  questionId: string,
  revisions: readonly ContentRevision[] = CONTENT_REVISIONS,
): boolean {
  if (answered === current) return true;
  return revisions.some(
    (r) =>
      r.testId === testId &&
      r.from === answered &&
      r.to === current &&
      !r.changed.includes(questionId),
  );
}

/** Je známo, čím se verze `answered` liší od `current`? Bez záznamu nejde z dnešního klíče nic odvodit. */
export const hasRevision = (
  testId: string,
  answered: string,
  current: string,
  revisions: readonly ContentRevision[] = CONTENT_REVISIONS,
): boolean => revisions.some((r) => r.testId === testId && r.from === answered && r.to === current);
