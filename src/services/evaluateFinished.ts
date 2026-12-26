import { hasRevision, type ContentRevision } from '../domain/contentRevisions';
import type { Repository } from '../data/db/repository';
import type { AnswerKey } from '../domain/answerKey';
import {
  isSelectionMode,
  lockedTests,
  testIdsOf,
  type Attempt,
  type QuestionResponse,
} from '../domain/attempt';
import { checkAnswerKey } from '../domain/answerKey';
import type { ValidCatalogItem } from '../domain/catalogItem';
import {
  evaluateAttempt,
  evaluateSelection,
  evaluationBlockers,
  isSubmitted,
  toResult,
  toSelectionResult,
  type SelectionEvaluation,
  type TestSource,
  type AttemptResult,
  type Evaluation,
} from '../domain/evaluation';

export interface EvaluationServices {
  repository: Repository;
  loadKey: (item: ValidCatalogItem) => Promise<AnswerKey>;
  now: () => number;
  /** Jen pro testy; výchozí je `CONTENT_REVISIONS`. */
  revisions?: readonly ContentRevision[];
}

export type FinishedEvaluation =
  | { status: 'not_available'; reasons: string[] }
  /** Běží jiný pokus téhož testu; klíč se kvůli němu nenačetl. */
  | { status: 'waiting'; runningId: string }
  | { status: 'failed'; message: string }
  /** Test už v prohlížeči není: zůstal jen uložený součet. */
  | { status: 'removed'; stored: AttemptResult }
  /** Pokus ze starší verze obsahu: uložený součet a rozbor jen nezměněných otázek. */
  | {
      status: 'outdated';
      stored: AttemptResult | null;
      evaluation: SelectionEvaluation | null;
      /** Proč chybí rozbor po otázkách. */
      reason: string | null;
    }
  /** Výběr otázek z jednoho i více testů: bez bodů. */
  | { status: 'selection'; evaluation: SelectionEvaluation; saveError: string | null }
  | {
      status: 'ready';
      evaluation: Evaluation;
      /** `null` = výsledek se nepodařilo uložit (`saveError`). */
      result: AttemptResult | null;
      saveError: string | null;
    };

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Vyhodnotí odevzdaný pokus, i dodatečně. Klíč se stáhne, až když je pokus odevzdaný, všechno
 * ostatní sedí a neběží (ani není v pauze) jiný pokus téhož testu.
 */
export async function evaluateFinished(
  services: EvaluationServices,
  attempt: Attempt,
  responses: ReadonlyMap<string, QuestionResponse>,
  item: ValidCatalogItem | null,
  catalog: readonly ValidCatalogItem[] = [],
): Promise<FinishedEvaluation> {
  const { repository, loadKey, now } = services;
  if (isSelectionMode(attempt.mode))
    return evaluateFinishedSelection(services, attempt, responses, catalog);
  if (item && isSubmitted(attempt) && item.test.contentVersion !== attempt.testContentVersion)
    return evaluateOutdated(services, attempt, responses, item);
  if (!item && isSubmitted(attempt)) {
    const stored = await repository.loadResult(attempt.id).catch(() => null);
    if (stored) return { status: 'removed', stored };
  }
  const test = item?.test ?? null;
  const reasons = evaluationBlockers(attempt, test);
  if (reasons.length || !item) return { status: 'not_available', reasons };

  let key: AnswerKey;
  try {
    const { attempts } = await repository.listAttempts();
    const locked = lockedTests(attempts, now());
    const running = testIdsOf(attempt)
      .map((id) => locked.get(id))
      .find((id) => id !== undefined);
    if (running) return { status: 'waiting', runningId: running };
    key = await loadKey(item);
  } catch (error) {
    return { status: 'failed', message: text(error) };
  }
  const evaluated = evaluateAttempt({ attempt, responses, test, key });
  if (evaluated.status === 'not_available') return evaluated;
  const { evaluation } = evaluated;
  try {
    const result = await repository.saveResult(toResult(attempt, evaluation, now()));
    return { status: 'ready', evaluation, result, saveError: null };
  } catch (error) {
    return { status: 'ready', evaluation, result: null, saveError: text(error) };
  }
}

async function evaluateFinishedSelection(
  services: EvaluationServices,
  attempt: Attempt,
  responses: ReadonlyMap<string, QuestionResponse>,
  catalog: readonly ValidCatalogItem[],
): Promise<FinishedEvaluation> {
  const { repository, loadKey, now } = services;
  if (!isSubmitted(attempt)) return { status: 'not_available', reasons: ['Pokus není odevzdaný.'] };
  const sources = new Map<string, TestSource>();
  const reasons: string[] = [];
  try {
    const locked = lockedTests((await repository.listAttempts()).attempts, now());
    const running = testIdsOf(attempt)
      .map((id) => locked.get(id))
      .find((id) => id !== undefined);
    if (running) return { status: 'waiting', runningId: running };
    for (const testId of testIdsOf(attempt)) {
      const item = catalog.find((i) => i.id === testId);
      if (!item || item.test.answerKey?.status !== 'verified') {
        reasons.push(`Test „${testId}“ nebo jeho ověřený klíč není k dispozici.`);
        continue;
      }
      const fresh = lockedTests((await repository.listAttempts()).attempts, now()).get(testId);
      if (fresh !== undefined) return { status: 'waiting', runningId: fresh };
      const key = await loadKey(item);
      const check = checkAnswerKey(item.test, key);
      if (check.usable) sources.set(testId, { test: item.test, key });
      else reasons.push(...check.reasons);
    }
  } catch (error) {
    return { status: 'failed', message: text(error) };
  }
  const evaluation = evaluateSelection(attempt, responses, sources, services.revisions);
  if (evaluation.questions.length === 0)
    return {
      status: 'not_available',
      reasons: reasons.length ? reasons : ['Testy se od pokusu změnily.'],
    };
  try {
    await repository.saveResult(toSelectionResult(attempt, evaluation, now()));
    return { status: 'selection', evaluation, saveError: null };
  } catch (error) {
    return { status: 'selection', evaluation, saveError: text(error) };
  }
}

/**
 * Uložený výsledek se jen čte; nic se nepřepisuje. Hlášení o starší verzi a uložený součet klíč
 * nepotřebují, takže se ukážou, i když klíč zrovna nejde načíst.
 */
async function evaluateOutdated(
  { repository, loadKey, now, revisions }: EvaluationServices,
  attempt: Attempt,
  responses: ReadonlyMap<string, QuestionResponse>,
  item: ValidCatalogItem,
): Promise<FinishedEvaluation> {
  let stored: AttemptResult | null = null;
  try {
    stored = await repository.loadResult(attempt.id);
  } catch {
    // poškozený výsledek se jen neukáže
  }
  const without = (reason: string | null): FinishedEvaluation => ({
    status: 'outdated',
    stored,
    evaluation: null,
    reason,
  });
  if (
    item.test.answerKey?.status !== 'verified' ||
    !hasRevision(item.id, attempt.testContentVersion, item.test.contentVersion, revisions)
  )
    return without(null);
  try {
    const locked = lockedTests((await repository.listAttempts()).attempts, now());
    if (locked.has(attempt.testId))
      return without('Rozbor po úlohách bude dostupný, až doběhne pokus tohoto testu.');
    const key = await loadKey(item);
    // Jiný klíč než ten, kterým vznikl uložený výsledek: rozbor by s ním nesouhlasil.
    if (!checkAnswerKey(item.test, key).usable || (stored && stored.keyVersion !== key.keyVersion))
      return without('Klíč se od vyhodnocení změnil, rozbor po úlohách není k dispozici.');
    const sources = new Map([[item.id, { test: item.test, key }]]);
    const evaluation = evaluateSelection(attempt, responses, sources, revisions);
    return {
      status: 'outdated',
      stored,
      evaluation: evaluation.questions.length ? evaluation : null,
      reason: null,
    };
  } catch (error) {
    return without(`Rozbor po úlohách se nepodařilo načíst. ${text(error)}`);
  }
}
