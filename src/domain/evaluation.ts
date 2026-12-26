import { isSameQuestion, type ContentRevision } from './contentRevisions';
import { z } from 'zod';
import { checkAnswerKey, type AnswerKey } from './answerKey';
import {
  answerState,
  type Attempt,
  type AttemptQuestion,
  type AttemptSection,
  type QuestionResponse,
  sourceOf,
} from './attempt';
import { idSchema, nonEmptyString } from './ids';
import { parseVersioned, type ParseResult } from './parse';
import { THIRDS_PER_POINT, type Scoring } from './scoring';
import type { OptionLabel, TestDefinition } from './testDefinition';

/**
 * Vyhodnocení odevzdaného pokusu. Čisté funkce: nic nenačítají ani nezapisují a odpovědi nemění.
 * Když cokoli chybí nebo nesedí, vrátí důvod místo výsledku; nikdy nulu ani odhad.
 */
export type Outcome = 'correct' | 'wrong' | 'unanswered' | 'incomplete';

const count = z.number().int().nonnegative();
export const tallySchema = z
  .strictObject({
    total: count,
    correct: count,
    wrong: count,
    unanswered: count,
    incomplete: count,
    /** Hrubé skóre v celých třetinách bodu. */
    thirds: z.number().int(),
  })
  .refine((t) => t.correct + t.wrong + t.unanswered + t.incomplete === t.total, {
    message: 'Součet stavů neodpovídá počtu otázek.',
  });
export type Tally = z.output<typeof tallySchema>;

export interface GroupReview {
  groupId: string;
  options: readonly OptionLabel[];
  mine: OptionLabel | null;
  correct: OptionLabel;
}
export interface QuestionReview {
  questionId: string;
  sectionId: string;
  number: number;
  outcome: Outcome;
  marked: boolean;
  groups: GroupReview[];
}
export interface Evaluation {
  keyVersion: string;
  scoring: Scoring;
  total: Tally;
  sections: Array<{ sectionId: string; title: string; tally: Tally }>;
  questions: QuestionReview[];
}
export type EvaluationResult =
  { status: 'available'; evaluation: Evaluation } | { status: 'not_available'; reasons: string[] };

export const isSubmitted = (a: Attempt): boolean =>
  a.status === 'submitted' || a.status === 'auto_submitted';

/**
 * Důvody, proč pokus nejde vyhodnotit, zjistitelné BEZ souboru klíče. Klíč se smí načíst, až když
 * je seznam prázdný; u neodevzdaného pokusu prázdný není nikdy.
 */
export function evaluationBlockers(attempt: Attempt, test: TestDefinition | null): string[] {
  if (!isSubmitted(attempt)) return ['Pokus není odevzdaný.'];
  if (!test || test.id !== attempt.testId) return ['Test není dostupný.'];
  const reasons: string[] = [];
  if (test.contentVersion !== attempt.testContentVersion)
    reasons.push('Obsah testu se od pokusu změnil, klíč patří k jiné verzi.');
  if (!test.answerKey) reasons.push('Klíč odpovědí není k dispozici.');
  else if (test.answerKey.status !== 'verified') reasons.push('Klíč odpovědí není ověřený.');
  if (!test.scoring) reasons.push('Bodování není definováno.');
  return reasons;
}

function outcomeOf(
  question: AttemptQuestion,
  response: QuestionResponse | undefined,
  groups: GroupReview[],
): Outcome {
  const state = answerState(question, response);
  if (state === 'empty') return 'unanswered';
  if (state === 'partial') return 'incomplete';
  return groups.every((g) => g.mine === g.correct) ? 'correct' : 'wrong';
}

function reviewQuestion(
  sectionId: string,
  question: AttemptQuestion,
  responses: ReadonlyMap<string, QuestionResponse>,
  answer: AnswerKey['answers'][string],
): QuestionReview {
  const response = responses.get(question.questionId);
  const groups = question.groups.map((g) => ({
    groupId: g.id,
    options: g.options,
    mine: response?.answers[g.id] ?? null,
    correct: typeof answer === 'string' ? answer : answer[g.id]!,
  }));
  return {
    questionId: question.questionId,
    sectionId,
    number: question.number,
    outcome: outcomeOf(question, response, groups),
    marked: response?.markedForReview ?? false,
    groups,
  };
}

function thirdsFor(outcome: Outcome, scoring: Scoring): number {
  if (outcome === 'incomplete') return scoring.multiGroup?.incomplete ?? scoring.unanswered;
  return scoring[outcome];
}

function tally(questions: readonly QuestionReview[], scoring: Scoring): Tally {
  const of = (outcome: Outcome) => questions.filter((q) => q.outcome === outcome).length;
  return {
    total: questions.length,
    correct: of('correct'),
    wrong: of('wrong'),
    unanswered: of('unanswered'),
    incomplete: of('incomplete'),
    thirds: questions.reduce((sum, q) => sum + thirdsFor(q.outcome, scoring), 0),
  };
}

export function evaluateAttempt(input: {
  attempt: Attempt;
  responses: ReadonlyMap<string, QuestionResponse>;
  test: TestDefinition | null;
  key: AnswerKey | null;
}): EvaluationResult {
  const { attempt, responses, test, key } = input;
  const blockers = evaluationBlockers(attempt, test);
  if (blockers.length || !test?.scoring) return { status: 'not_available', reasons: blockers };
  const check = checkAnswerKey(test, key);
  if (!check.usable || !key) return { status: 'not_available', reasons: check.reasons };
  const scoring = test.scoring;

  const reviewSection = (section: AttemptSection): QuestionReview[] =>
    section.questions.map((question) =>
      reviewQuestion(section.sectionId, question, responses, key.answers[question.questionId]!),
    );

  const bySection = attempt.sections.map((section) => ({
    section,
    questions: reviewSection(section),
  }));
  const questions = bySection.flatMap((s) => s.questions);
  return {
    status: 'available',
    evaluation: {
      keyVersion: key.keyVersion,
      scoring,
      total: tally(questions, scoring),
      sections: bySection.map((s) => ({
        sectionId: s.section.sectionId,
        title: s.section.title,
        tally: tally(s.questions, scoring),
      })),
      questions,
    },
  };
}

/* ------------------------------ uložený výsledek ------------------------------ */

export const RESULT_SCHEMA_VERSION = 1;
export const outcomeSchema = z.enum(['correct', 'wrong', 'unanswered', 'incomplete']);

/** Uložený souhrn. Správné odpovědi se do prohlížeče neukládají. */
export const attemptResultSchema = z.strictObject({
  schemaVersion: z.literal(RESULT_SCHEMA_VERSION),
  attemptId: z.string().min(1).max(100),
  testId: idSchema,
  testContentVersion: nonEmptyString,
  keyVersion: nonEmptyString,
  scoringVersion: nonEmptyString,
  evaluatedAt: z.number().int().nonnegative(),
  total: tallySchema,
  sections: z.array(z.strictObject({ sectionId: idSchema, tally: tallySchema })).min(1),
  /** Stav po otázkách bez písmen odpovědí. Do zálohy nepatří. Starší výsledky ho nemají. */
  outcomes: z.array(z.strictObject({ questionId: idSchema, outcome: outcomeSchema })).optional(),
});
export type AttemptResult = z.output<typeof attemptResultSchema>;

export const parseAttemptResult = (raw: unknown): ParseResult<AttemptResult> =>
  parseVersioned(attemptResultSchema, raw, RESULT_SCHEMA_VERSION, 'Výsledek');

export function toResult(attempt: Attempt, e: Evaluation, now: number): AttemptResult {
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    attemptId: attempt.id,
    testId: attempt.testId,
    testContentVersion: attempt.testContentVersion,
    keyVersion: e.keyVersion,
    scoringVersion: e.scoring.version,
    evaluatedAt: now,
    total: e.total,
    sections: e.sections.map((s) => ({ sectionId: s.sectionId, tally: s.tally })),
    outcomes: e.questions.map((q) => ({ questionId: q.questionId, outcome: q.outcome })),
  };
}

export interface TestSource {
  test: TestDefinition;
  key: AnswerKey;
}
export interface SelectionEvaluation {
  questions: QuestionReview[];
  /** Otázky, které teď nejde vyhodnotit (test se změnil, chybí klíč). */
  skipped: number;
  total: Tally;
  keyVersion: string;
}

/**
 * Vyhodnocení výběru otázek z jednoho i více testů. Bez bodů: hrubé skóre patří celým testům a
 * oddílům. `sources` obsahuje jen testy s použitelným klíčem.
 */
export function evaluateSelection(
  attempt: Attempt,
  responses: ReadonlyMap<string, QuestionResponse>,
  sources: ReadonlyMap<string, TestSource>,
  revisions?: readonly ContentRevision[],
): SelectionEvaluation {
  const questions: QuestionReview[] = [];
  const versions = new Set<string>();
  let skipped = 0;
  for (const section of attempt.sections)
    for (const question of section.questions) {
      const from = sourceOf(attempt, section, question);
      const found = sources.get(from.testId);
      const answer =
        found &&
        isSameQuestion(
          from.testId,
          from.testContentVersion,
          found.test.contentVersion,
          from.questionId,
          revisions,
        )
          ? found.key.answers[from.questionId]
          : undefined;
      if (answer === undefined) {
        skipped++;
        continue;
      }
      versions.add(`${from.testId}:${found!.key.keyVersion}`);
      questions.push(reviewQuestion(section.sectionId, question, responses, answer));
    }
  const plain = tally(questions, { ...NO_POINTS });
  return {
    questions,
    skipped,
    total: plain,
    keyVersion: [...versions].sort().join(' ').slice(0, 500) || 'zadny',
  };
}

const NO_POINTS: Scoring = {
  version: 'bez-bodu',
  unit: 'third',
  correct: 0,
  wrong: 0,
  unanswered: 0,
  source: 'procvičování',
  multiGroup: null,
};

export function toSelectionResult(
  attempt: Attempt,
  e: SelectionEvaluation,
  now: number,
): AttemptResult {
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    attemptId: attempt.id,
    testId: attempt.testId,
    testContentVersion: attempt.testContentVersion,
    keyVersion: e.keyVersion,
    scoringVersion: NO_POINTS.version,
    evaluatedAt: now,
    total: e.total,
    sections: attempt.sections.map((s) => ({ sectionId: s.sectionId, tally: e.total })),
    outcomes: e.questions.map((q) => ({ questionId: q.questionId, outcome: q.outcome })),
  };
}

/* ------------------------------ zobrazení ------------------------------ */

const decimal = new Intl.NumberFormat('cs', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('cs', { maximumFractionDigits: 1 });

/** Zaokrouhluje se až tady: třetiny → body na dvě desetinná místa. */
export const formatThirds = (thirds: number): string =>
  decimal.format(thirds / THIRDS_PER_POINT).replace('-', '−');

/** Podíl správných ze všech otázek pokusu (včetně nezodpovězených). */
export const percentCorrect = (t: Tally): string =>
  t.total === 0 ? '–' : `${percent.format((100 * t.correct) / t.total)} %`;

/** Body jako zlomek, např. „+1“, „−1/3“, „0“. */
export function thirdsLabel(thirds: number): string {
  const sign = thirds > 0 ? '+' : thirds < 0 ? '−' : '';
  const size = Math.abs(thirds);
  return `${sign}${size % THIRDS_PER_POINT === 0 ? size / THIRDS_PER_POINT : `${size}/${THIRDS_PER_POINT}`}`;
}

export const scoringText = (s: Scoring): string =>
  `správně ${thirdsLabel(s.correct)}, špatně ${thirdsLabel(s.wrong)}, nezodpovězeno ${thirdsLabel(s.unanswered)}`;

/** Pravidlo pro úlohy s více výběry včetně poznámky o zdroji; `null` = test ho nemá. */
export const multiGroupText = (s: Scoring): string | null =>
  s.multiGroup &&
  `všechny výběry správně ${thirdsLabel(s.correct)}, vyplněné a aspoň jeden špatně ${thirdsLabel(s.wrong)}, neúplná ${thirdsLabel(s.multiGroup.incomplete)} (${s.multiGroup.note})`;

export type ReviewFilter = 'all' | 'wrong' | 'unanswered' | 'marked';
export const matchesFilter = (q: QuestionReview, filter: ReviewFilter): boolean =>
  filter === 'all' ||
  (filter === 'wrong' && q.outcome === 'wrong') ||
  (filter === 'unanswered' && (q.outcome === 'unanswered' || q.outcome === 'incomplete')) ||
  (filter === 'marked' && q.marked);
