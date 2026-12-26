import { hasRevision, isSameQuestion } from '../domain/contentRevisions';
import {
  lockedTests,
  settleExpired,
  sourceOf,
  testIdsOf,
  isSelectionMode,
  type Attempt,
  type QuestionResponse,
  type QuestionSource,
} from '../domain/attempt';
import { isValid, type CatalogItem, type ValidCatalogItem } from '../domain/catalogItem';
import {
  evaluateAttempt,
  evaluateSelection,
  evaluationBlockers,
  isSubmitted,
  toResult,
  toSelectionResult,
  type Outcome,
  type TestSource,
} from '../domain/evaluation';
import { checkAnswerKey } from '../domain/answerKey';
import { flattenQuestions } from '../domain/testDefinition';
import type { EvaluationServices } from './evaluateFinished';

/** Jedna otázka jednoho dokončeného pokusu se vším, co o ní víme. */
export interface QuestionFact extends QuestionSource {
  /** `null` = bez typu (nebo se test od pokusu změnil). */
  type: string | null;
  /** `null` = nevyhodnoceno. */
  outcome: Outcome | null;
  /** `null` = neměřeno. */
  ms: number | null;
  /** Otázka se od pokusu změnila: nepočítá se do chybných otázek ani statistik. */
  superseded: boolean;
}

export interface HistoryEntry {
  attempt: Attempt;
  finishedAt: number;
  questions: QuestionFact[];
  /** Body celého testu nebo oddílu v třetinách; `null` = nejsou (i u výběru otázek). */
  points: { thirds: number; max: number | null } | null;
  /** Podíl správných z vyhodnocených otázek; `null` = nevyhodnoceno. */
  score: { correct: number; total: number } | null;
  /** Pokus vznikl ve starší verzi obsahu testu. */
  outdated: boolean;
  /** Proč něco chybí (běžící pokus, klíč není k dispozici…). */
  note: string | null;
}

export interface History {
  /** Dokončené pokusy, nejnovější první. */
  entries: HistoryEntry[];
  /** Všechny čitelné pokusy včetně rozpracovaných a zahozených (kvůli opakování). */
  attempts: Attempt[];
  /** Testy, jejichž klíč se teď nenačítá, s id pokusu, který to způsobuje. */
  locked: Map<string, string>;
  invalid: number;
}

/**
 * Jediné místo, které pro historii, statistiky a procvičování vyhodnocuje dokončené pokusy.
 * Klíč testu se nenačte, dokud běží jakýkoli pokus s otázkou z něj; do té doby platí stavy po
 * otázkách uložené dřív.
 */
export async function loadHistory(
  { repository, loadKey, now, revisions }: EvaluationServices,
  items: readonly CatalogItem[],
): Promise<History> {
  const list = await repository.listAttempts();
  const time = now();
  const attempts = list.attempts.map((a) => settleExpired(a, time));
  const locked = lockedTests(list.attempts, time);
  const catalog = new Map(items.filter(isValid).map((i) => [i.id, i]));

  const keys = new Map<string, Promise<TestSource | string>>();
  const sourceFor = (testId: string): Promise<TestSource | string> => {
    let found = keys.get(testId);
    if (!found) {
      found = (async () => {
        if (locked.has(testId)) return 'Běží pokus s otázkami z tohoto testu.';
        const item = catalog.get(testId);
        if (!item) return 'Test není dostupný.';
        if (item.test.answerKey?.status !== 'verified') return 'Ověřený klíč není k dispozici.';
        try {
          // Pokus mohl začít během načítání ostatních klíčů.
          const running = lockedTests((await repository.listAttempts()).attempts, now());
          if (running.has(testId)) return 'Běží pokus s otázkami z tohoto testu.';
          const key = await loadKey(item);
          const check = checkAnswerKey(item.test, key);
          return check.usable ? { test: item.test, key } : check.reasons.join(' ');
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      })();
      keys.set(testId, found);
    }
    return found;
  };

  const entries: HistoryEntry[] = [];
  for (const attempt of attempts) {
    if (!isSubmitted(attempt)) continue;
    const loaded = await repository.loadAttempt(attempt.id);
    if (!loaded) continue;
    let stored = null;
    try {
      stored = await repository.loadResult(attempt.id);
    } catch {
      // poškozený výsledek se jen nepoužije, spočítá se znovu
    }
    entries.push(
      await entryOf(attempt, loaded.responses, loaded.timings, stored, catalog, sourceFor, {
        repository,
        time,
        revisions,
      }),
    );
  }
  entries.sort((a, b) => b.attempt.startedAt - a.attempt.startedAt);
  return { entries, attempts, locked, invalid: list.invalid };
}

async function entryOf(
  attempt: Attempt,
  responses: ReadonlyMap<string, QuestionResponse>,
  timings: ReadonlyMap<string, number>,
  stored: Awaited<ReturnType<EvaluationServices['repository']['loadResult']>>,
  catalog: ReadonlyMap<string, ValidCatalogItem>,
  sourceFor: (testId: string) => Promise<TestSource | string>,
  {
    repository,
    time,
    revisions,
  }: {
    repository: EvaluationServices['repository'];
    time: number;
    revisions: EvaluationServices['revisions'];
  },
): Promise<HistoryEntry> {
  const selection = isSelectionMode(attempt.mode);
  const fresh = new Map<string, Outcome>();
  let note: string | null = null;
  let thirds: number | null = null;
  let result = null;

  const current = catalog.get(attempt.testId)?.test;
  const outdated = !selection && !!current && current.contentVersion !== attempt.testContentVersion;

  if (
    outdated &&
    hasRevision(attempt.testId, attempt.testContentVersion, current.contentVersion, revisions)
  ) {
    // Jen nezměněné otázky a jen klíčem, kterým vznikl uložený výsledek. Nic se neukládá.
    const source = await sourceFor(attempt.testId);
    if (typeof source === 'string') note = source;
    else if (!stored || stored.keyVersion === source.key.keyVersion) {
      const sources = new Map([[attempt.testId, source]]);
      for (const q of evaluateSelection(attempt, responses, sources, revisions).questions)
        fresh.set(q.questionId, q.outcome);
    }
  } else if (outdated) {
    note = 'Obsah testu se od pokusu změnil.';
  } else if (selection) {
    const sources = new Map<string, TestSource>();
    for (const testId of testIdsOf(attempt)) {
      const source = await sourceFor(testId);
      if (typeof source === 'string') note = source;
      else sources.set(testId, source);
    }
    const e = evaluateSelection(attempt, responses, sources, revisions);
    for (const q of e.questions) fresh.set(q.questionId, q.outcome);
    if (e.questions.length) result = toSelectionResult(attempt, e, time);
  } else {
    const test = catalog.get(attempt.testId)?.test ?? null;
    const blockers = evaluationBlockers(attempt, test);
    const source = blockers.length ? blockers.join(' ') : await sourceFor(attempt.testId);
    if (typeof source === 'string') note = source;
    else {
      const e = evaluateAttempt({ attempt, responses, test: source.test, key: source.key });
      if (e.status === 'available') {
        for (const q of e.evaluation.questions) fresh.set(q.questionId, q.outcome);
        thirds = e.evaluation.total.thirds;
        result = toResult(attempt, e.evaluation, time);
      } else note = e.reasons.join(' ');
    }
  }
  if (result) {
    try {
      await repository.saveResult(result);
    } catch {
      // jen mezipaměť: pokus uzavřený termínem ještě není v úložišti odevzdaný
    }
  }

  const known = new Map(stored?.outcomes?.map((o) => [o.questionId, o.outcome]));
  const questions = attempt.sections.flatMap((section) =>
    section.questions.map((q): QuestionFact => {
      const from = sourceOf(attempt, section, q);
      const test = catalog.get(from.testId)?.test;
      const same =
        !!test &&
        isSameQuestion(
          from.testId,
          from.testContentVersion,
          test.contentVersion,
          from.questionId,
          revisions,
        );
      const type = same
        ? (flattenQuestions(test).find((f) => f.question.id === from.questionId)?.question
            .topicId ?? null)
        : null;
      return {
        ...from,
        // Nezměněná otázka ze starší verze se dál páruje s dnešní.
        testContentVersion: same ? test.contentVersion : from.testContentVersion,
        superseded: !!test && !same,
        type,
        outcome: fresh.get(q.questionId) ?? known.get(q.questionId) ?? null,
        ms: timings.get(q.questionId) ?? null,
      };
    }),
  );

  const evaluated = questions.filter((q) => q.outcome !== null);
  // U starší verze platí uložený součet, ne přepočet z nezměněných otázek.
  let score =
    outdated && stored
      ? { correct: stored.total.correct, total: stored.total.total }
      : evaluated.length
        ? {
            correct: evaluated.filter((q) => q.outcome === 'correct').length,
            total: evaluated.length,
          }
        : null;
  let points: HistoryEntry['points'] = null;
  if (!selection) {
    // Výsledek uložený dřív (Fáze 4) má body i bez stavů po otázkách.
    if (thirds === null && stored) thirds = stored.total.thirds;
    if (!score && stored) score = { correct: stored.total.correct, total: stored.total.total };
    const perQuestion = catalog.get(attempt.testId)?.test.scoring?.correct;
    if (thirds !== null)
      points = {
        thirds,
        max: perQuestion === undefined ? null : perQuestion * questions.length,
      };
  }
  return {
    attempt,
    finishedAt: attempt.finishedAt!,
    questions,
    points,
    score,
    outdated,
    // Poznámka má smysl jen tam, kde opravdu něco chybí.
    note: score && evaluated.length === questions.length ? null : note,
  };
}
