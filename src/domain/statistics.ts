import { isSelectionMode, sourceOf, type Attempt } from './attempt';
import type { HistoryEntry, QuestionFact } from '../services/history';

/** Pod tímto počtem odpovědí se u typu píše „málo dat“. */
export const MIN_ANSWERS = 10;

export const questionKey = (q: { testId: string; questionId: string }): string =>
  `${q.testId}/${q.questionId}`;

/** Pro každou otázku id pokusu, ve kterém ji uživatel dostal poprvé (i zahozeného). */
export function firstExposure(
  attempts: readonly Attempt[],
  superseded: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const first = new Map<string, string>();
  for (const a of [...attempts].sort((x, y) => x.startedAt - y.startedAt))
    for (const s of a.sections) {
      // Oddíl, který se nikdy nespustil, uživatel neviděl.
      if (s.startedAt === null) continue;
      for (const q of s.questions) {
        const key = questionKey(sourceOf(a, s, q));
        // Starší znění otázky se nepočítá jako setkání s dnešním.
        if (!superseded.has(`${a.id}/${key}`) && !first.has(key)) first.set(key, a.id);
      }
    }
  return first;
}

/**
 * Pro každý test id prvního pokusu o něj (celého testu nebo oddílu, i zahozeného). Výběry otázek se
 * nepočítají: opakovaný je jen pokus stejného testu.
 */
export function firstTestAttempt(attempts: readonly Attempt[]): Map<string, string> {
  const first = new Map<string, string>();
  for (const a of [...attempts].sort((x, y) => x.startedAt - y.startedAt))
    if (!isSelectionMode(a.mode) && !first.has(a.testId)) first.set(a.testId, a.id);
  return first;
}

export interface TrendPoint {
  attemptId: string;
  testTitle: string;
  finishedAt: number;
  repeated: boolean;
  /** `null` = nevyhodnoceno; v grafu mezera, nikdy nula. */
  points: number | null;
  percent: number | null;
}

/** Hlavní trend: jen celé testy s limitem. */
export function trend(
  entries: readonly HistoryEntry[],
  attempts: readonly Attempt[],
  firstOnly: boolean,
): TrendPoint[] {
  const first = firstTestAttempt(attempts);
  return entries
    .filter((e) => e.attempt.mode === 'full_test')
    .map((e) => ({
      attemptId: e.attempt.id,
      testTitle: e.attempt.testTitle,
      finishedAt: e.finishedAt,
      repeated: first.get(e.attempt.testId) !== e.attempt.id,
      points: e.points ? e.points.thirds / 3 : null,
      percent: e.score ? (100 * e.score.correct) / e.score.total : null,
    }))
    .filter((p) => !firstOnly || !p.repeated)
    .sort((a, b) => a.finishedAt - b.finishedAt);
}

export interface GroupStats {
  id: string | null;
  title: string;
  /** Vyhodnocené otázky. */
  questions: number;
  /** Z nich aspoň částečně zodpovězené. */
  answered: number;
  correct: number;
  /** Ze všech vyhodnocených; `null`, když není ani jedna odpověď. */
  percent: number | null;
  /** Průměr jen z naměřených; `null` = neměřeno. */
  averageMs: number | null;
}

/**
 * Otázky do statistik oddílů a typů: všechny dokončené pokusy kromě opakování chybných otázek
 * (tam jsou chyby vybrané záměrně). `firstOnly` = jen první setkání s každou otázkou.
 */
export function statisticsFacts(
  entries: readonly HistoryEntry[],
  attempts: readonly Attempt[],
  firstOnly: boolean,
): QuestionFact[] {
  const superseded = new Set(
    entries.flatMap((e) =>
      e.questions.filter((q) => q.superseded).map((q) => `${e.attempt.id}/${questionKey(q)}`),
    ),
  );
  const first = firstExposure(attempts, superseded);
  return entries
    .filter((e) => e.attempt.mode !== 'wrong_answers')
    .flatMap((e) =>
      e.questions.filter(
        (q) => !q.superseded && (!firstOnly || first.get(questionKey(q)) === e.attempt.id),
      ),
    );
}

export function groupStats(
  facts: readonly QuestionFact[],
  keyOf: (q: QuestionFact) => string | null,
  titleOf: (q: QuestionFact) => string,
): GroupStats[] {
  const groups = new Map<string | null, QuestionFact[]>();
  for (const q of facts) {
    if (q.outcome === null) continue;
    const key = keyOf(q);
    groups.set(key, [...(groups.get(key) ?? []), q]);
  }
  return [...groups].map(([id, list]) => {
    const answered = list.filter((q) => q.outcome !== 'unanswered').length;
    const correct = list.filter((q) => q.outcome === 'correct').length;
    return {
      id,
      title: titleOf(list[0]!),
      questions: list.length,
      answered,
      correct,
      percent: answered ? (100 * correct) / list.length : null,
      averageMs: averageMs(list),
    };
  });
}

export function averageMs(facts: readonly { ms: number | null }[]): number | null {
  const measured = facts.flatMap((q) => (q.ms === null ? [] : [q.ms]));
  return measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : null;
}

/** Nejslabší typy jen z těch, které mají dost odpovědí a známý typ. */
export const weakest = (types: readonly GroupStats[], count = 3): GroupStats[] =>
  types
    .filter((t) => t.id !== null && t.answered >= MIN_ANSWERS && t.percent !== null)
    .sort((a, b) => a.percent! - b.percent!)
    .slice(0, count);
