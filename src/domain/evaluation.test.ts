import {
  attemptResultSchema,
  evaluateAttempt,
  evaluationBlockers,
  formatThirds,
  matchesFilter,
  percentCorrect,
  toResult,
  type Evaluation,
} from './evaluation';
import {
  closeSection,
  createAttempt,
  emptyResponse,
  startNextSection,
  type Attempt,
  type AttemptMode,
  type QuestionResponse,
} from './attempt';
import type { AnswerKey } from './answerKey';
import { groupsOf, type OptionLabel, type TestDefinition } from './testDefinition';
import { makeScoredTest, makeScoring, makeTimedKey } from '../test/fixtures';

/* Všechna data jsou syntetická. */
const ABCD: OptionLabel[] = ['A', 'B', 'C', 'D'];
const EFGH: OptionLabel[] = ['E', 'F', 'G', 'H'];

function finished(test: TestDefinition, mode: AttemptMode = 'full_test', sectionId?: string) {
  let a = createAttempt(test, { id: 'a1', mode, sectionId: sectionId ?? null, now: 1000 });
  while (a.status === 'in_progress')
    a = startNextSection(
      closeSection(a, a.sections.find((s) => s.status === 'active')!.sectionId, 2000),
      2000,
    );
  return a;
}
type Answers = Record<string, Record<string, OptionLabel>>;
const responsesOf = (attempt: Attempt, answers: Answers, marked: string[] = []) =>
  new Map<string, QuestionResponse>(
    attempt.sections.flatMap((s) =>
      s.questions
        .filter((q) => answers[q.questionId] || marked.includes(q.questionId))
        .map((q) => [
          q.questionId,
          {
            ...emptyResponse(attempt.id, s.sectionId, q.questionId),
            answers: answers[q.questionId] ?? {},
            markedForReview: marked.includes(q.questionId),
          },
        ]),
    ),
  );
function evaluate(
  answers: Answers,
  o: { test?: TestDefinition; key?: AnswerKey | null; attempt?: Attempt; marked?: string[] } = {},
) {
  const test = o.test ?? makeScoredTest();
  const attempt = o.attempt ?? finished(test);
  const key = o.key === undefined ? makeTimedKey() : o.key;
  return evaluateAttempt({
    attempt,
    responses: responsesOf(attempt, answers, o.marked),
    test,
    key,
  });
}
const available = (r: ReturnType<typeof evaluate>): Evaluation => {
  if (r.status !== 'available') throw new Error(r.reasons.join(' '));
  return r.evaluation;
};

/** Syntetický test v rozsahu 33 + 33 úloh; úlohy 7–9 mají dvě skupiny. */
function bigTest(): { test: TestDefinition; key: AnswerKey } {
  const question = (n: number) => ({
    id: `bq-${n}`,
    order: n,
    image: `questions/bq-${n}.png`,
    options: n >= 7 && n <= 9 ? [...ABCD, ...EFGH] : ABCD,
    ...(n >= 7 && n <= 9
      ? {
          optionGroups: [
            { id: 'g1', options: ABCD },
            { id: 'g2', options: EFGH },
          ],
        }
      : {}),
    topicId: null,
  });
  const range = (from: number) => Array.from({ length: 33 }, (_, i) => question(from + i));
  const base = makeScoredTest();
  const test = makeScoredTest({
    sections: [
      { ...base.sections[0]!, questions: range(1) },
      { ...base.sections[1]!, questions: range(34) },
    ],
  });
  const answers = Object.fromEntries(
    test.sections
      .flatMap((s) => s.questions)
      .map((q) => [q.id, q.optionGroups ? { g1: 'C' as const, g2: 'E' as const } : ('B' as const)]),
  );
  return { test, key: makeTimedKey({ answers }) };
}
const fill = (test: TestDefinition, pick: (options: OptionLabel[]) => OptionLabel) =>
  Object.fromEntries(
    test.sections
      .flatMap((s) => s.questions)
      .map((q) => [q.id, Object.fromEntries(groupsOf(q).map((g) => [g.id, pick(g.options)]))]),
  );

describe('bodování celého testu (66 úloh)', () => {
  const { test, key } = bigTest();
  const run = (answers: Answers) => available(evaluate(answers, { test, key }));

  it('vše správně = 66', () => {
    const all = fill(test, (options) => (options[0] === 'E' ? 'E' : 'B'));
    for (const n of [7, 8, 9]) all[`bq-${n}`] = { g1: 'C', g2: 'E' };
    const full = run(all);
    expect(full.total).toMatchObject({ total: 66, correct: 66, thirds: 198 });
    expect(formatThirds(full.total.thirds)).toBe('66');
    expect(percentCorrect(full.total)).toMatch(/^100\s%$/);
    expect(full.sections.map((s) => s.tally.thirds)).toEqual([99, 99]);
  });

  it('vše špatně = −22', () => {
    const e = run(fill(test, (options) => (options[0] === 'E' ? 'H' : 'D')));
    expect(e.total).toMatchObject({ wrong: 66, correct: 0, thirds: -66 });
    expect(formatThirds(e.total.thirds)).toBe('−22');
  });

  it('prázdný test = 0', () => {
    const e = run({});
    expect(e.total).toMatchObject({ unanswered: 66, thirds: 0 });
    expect(formatThirds(e.total.thirds)).toBe('0');
    expect(percentCorrect(e.total)).toMatch(/^0\s%$/);
  });
});

describe('otázka se dvěma skupinami', () => {
  // Klíč je g1 = B, g2 = G: všech 25 kombinací včetně nevyplněných.
  for (const g1 of [null, ...ABCD])
    for (const g2 of [null, ...EFGH]) {
      const expected =
        g1 === null && g2 === null
          ? ['unanswered', 0]
          : g1 === null || g2 === null
            ? ['incomplete', 0]
            : g1 === 'B' && g2 === 'G'
              ? ['correct', 3]
              : ['wrong', -1];
      it(`${g1 ?? '–'} + ${g2 ?? '–'} → ${expected[0]}`, () => {
        const e = available(evaluate({ 'tq-2': { ...(g1 ? { g1 } : {}), ...(g2 ? { g2 } : {}) } }));
        expect(e.questions.find((q) => q.questionId === 'tq-2')!.outcome).toBe(expected[0]);
        expect(e.total.thirds).toBe(expected[1]);
        expect(e.total.correct + e.total.wrong + e.total.unanswered + e.total.incomplete).toBe(5);
      });
    }
});

describe('pravidla vyhodnocení', () => {
  it('součty po oddílech a zaokrouhlení až při zobrazení', () => {
    const e = available(
      evaluate({
        'tq-1': { g1: 'A' },
        'tq-3': { g1: 'A' },
        'tq-4': { g1: 'A' },
        'tq-5': { g1: 'A' },
      }),
    );
    expect(e.total).toEqual({
      total: 5,
      correct: 2,
      wrong: 2,
      unanswered: 1,
      incomplete: 0,
      thirds: 4,
    });
    expect(e.sections.map((s) => s.tally.thirds)).toEqual([2, 2]);
    expect(formatThirds(4)).toBe('1,33');
    expect(formatThirds(2)).toBe('0,67');
    expect(percentCorrect(e.total)).toMatch(/^40\s%$/);
  });

  it('pokus s jedním oddílem počítá jen jeho otázky', () => {
    const test = makeScoredTest();
    for (const mode of ['section', 'untimed_practice'] as const) {
      const attempt = finished(test, mode, 'analytic');
      const e = available(evaluate({ 'tq-4': { g1: 'D' } }, { test, attempt }));
      expect(e.total).toMatchObject({ total: 2, correct: 1, unanswered: 1, thirds: 3 });
      expect(e.sections).toHaveLength(1);
      expect(e.questions.map((q) => q.number)).toEqual([4, 5]);
    }
  });

  it('chybějící, neověřený nebo cizí klíč, jiná verze a chybějící bodování nedají výsledek', () => {
    const test = makeScoredTest();
    const attempt = finished(test);
    const none = (o: Parameters<typeof evaluate>[1], reason: RegExp) => {
      const r = evaluate({ 'tq-1': { g1: 'A' } }, { attempt, ...o });
      expect(r).toEqual({ status: 'not_available', reasons: expect.any(Array) });
      if (r.status === 'not_available') expect(r.reasons.join(' ')).toMatch(reason);
    };
    none({ key: null }, /nebyl načten/);
    none({ test: { ...test, answerKey: null } }, /není k dispozici/);
    none(
      { test: { ...test, answerKey: { file: 'answer-key.json', status: 'unverified' } } },
      /není ověřený/,
    );
    none({ key: makeTimedKey({ status: 'unverified', verifiedAt: null }) }, /není ověřený/);
    none({ key: makeTimedKey({ testContentVersion: 'v2' }) }, /jiné verzi/);
    none({ key: makeTimedKey({ testId: 'synthetic-jiny' }) }, /jinému testu/);
    none({ test: { ...test, contentVersion: 'v2' } }, /změnil/);
    none({ test: { ...test, scoring: null } }, /Bodování není definováno/);
    const { 'tq-5': _missing, ...partial } = makeTimedKey().answers;
    none({ key: makeTimedKey({ answers: partial }) }, /nepokrývá/);
  });

  it('neodevzdaný ani zahozený pokus se nevyhodnotí a klíč se nesmí načíst', () => {
    const test = makeScoredTest();
    const running = createAttempt(test, { id: 'a1', mode: 'full_test', now: 0 });
    const pause = closeSection(running, 'verbal', 10);
    const abandoned: Attempt = { ...pause, status: 'abandoned', finishedAt: 20 };
    for (const attempt of [running, pause, abandoned]) {
      expect(evaluationBlockers(attempt, test)).toEqual(['Pokus není odevzdaný.']);
      expect(evaluate({}, { test, attempt }).status).toBe('not_available');
    }
    expect(evaluationBlockers(finished(test), test)).toEqual([]);
    expect(evaluationBlockers(finished(test), null)).toHaveLength(1);
  });

  it('dodatečné vyhodnocení: klíč přibyl po pokusu, odpovědi se nemění', () => {
    const before = makeScoredTest({ answerKey: null, scoring: null });
    const attempt = finished(before);
    const responses = responsesOf(attempt, { 'tq-1': { g1: 'A' } });
    const copy = structuredClone([attempt, [...responses]]);
    const run = (test: TestDefinition, key: AnswerKey | null) =>
      evaluateAttempt({ attempt, responses, test, key });
    expect(run(before, null).status).toBe('not_available');
    expect(available(run(makeScoredTest(), makeTimedKey())).total.correct).toBe(1);
    expect([attempt, [...responses]]).toEqual(copy);
  });

  it('uložený souhrn nese verzi klíče a bodování, ale žádnou odpověď', () => {
    const test = makeScoredTest({ scoring: makeScoring({ version: 's-2' }) });
    const attempt = finished(test);
    const e = available(evaluate({ 'tq-1': { g1: 'A' } }, { test, attempt }));
    const result = attemptResultSchema.parse(toResult(attempt, e, 5000));
    expect(result).toMatchObject({ keyVersion: 'k1', scoringVersion: 's-2', evaluatedAt: 5000 });
    expect(JSON.stringify(result)).not.toMatch(/"[A-H]"/);
  });

  it('filtry rozboru', () => {
    const e = available(
      evaluate(
        { 'tq-1': { g1: 'A' }, 'tq-2': { g1: 'B' }, 'tq-3': { g1: 'A' } },
        { marked: ['tq-1', 'tq-4'] },
      ),
    );
    const numbers = (f: Parameters<typeof matchesFilter>[1]) =>
      e.questions.filter((q) => matchesFilter(q, f)).map((q) => q.number);
    expect(numbers('all')).toEqual([1, 2, 3, 4, 5]);
    expect(numbers('wrong')).toEqual([3]);
    expect(numbers('unanswered')).toEqual([2, 4, 5]);
    expect(numbers('marked')).toEqual([1, 4]);
  });
});
