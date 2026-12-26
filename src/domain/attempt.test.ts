import { makeSyntheticTest, makeTimedTest } from '../test/fixtures';
import {
  activeSection,
  answerState,
  closeSection,
  createAttempt,
  emptyResponse,
  parseAttempt,
  remainingMs,
  responseProblem,
  settleExpired,
  startNextSection,
  startProblem,
  summarize,
  waitingSection,
  withAnswer,
} from './attempt';

const T0 = 1_000_000;
const start = () => createAttempt(makeTimedTest(), { id: 'a1', mode: 'full_test', now: T0 });

describe('založení pokusu', () => {
  it('spustí jen první oddíl; druhý nemá termín, dokud ho uživatel nespustí', () => {
    const a = start();
    expect(a.sections.map((s) => [s.sectionId, s.status, s.deadlineAt])).toEqual([
      ['verbal', 'active', T0 + 60_000],
      ['analytic', 'pending', null],
    ]);
    expect(parseAttempt(JSON.parse(JSON.stringify(a))).ok).toBe(true);
  });

  it('neověřený test, neověřený limit a neznámý oddíl spustit nejde', () => {
    const unverified = makeTimedTest();
    unverified.metadata.verified = false;
    expect(startProblem(unverified, 'full_test')).toBe('unverified');
    expect(startProblem(unverified, 'untimed_practice', 'verbal')).toBe('unverified');
    expect(() => createAttempt(unverified, { id: 'x', mode: 'full_test', now: 0 })).toThrow();
    const noLimit = makeSyntheticTest();
    noLimit.metadata.verified = true;
    expect(startProblem(noLimit, 'full_test')).toBe('time-limit-unverified');
    expect(startProblem(noLimit, 'untimed_practice', 'synthetic-section-a')).toBeNull();
    expect(startProblem(makeTimedTest(), 'section', 'jiny')).toBe('unknown-section');
  });

  it('samostatný oddíl má limit, procvičování ne', () => {
    const section = createAttempt(makeTimedTest(), {
      id: 'a',
      mode: 'section',
      sectionId: 'analytic',
      now: T0,
    });
    expect(section.sections.map((s) => s.deadlineAt)).toEqual([T0 + 90_000]);
    const practice = createAttempt(makeTimedTest(), {
      id: 'a',
      mode: 'untimed_practice',
      sectionId: 'analytic',
      now: T0,
    });
    expect(remainingMs(activeSection(practice)!, T0 + 1e12)).toBeNull();
    expect(settleExpired(practice, T0 + 1e12)).toBe(practice);
    expect(closeSection(practice, 'analytic', T0 + 5).status).toBe('submitted');
  });
});

describe('přechody oddílů', () => {
  it('předčasné ukončení: čas se nepřevádí, druhý oddíl čeká a dostane celý svůj limit', () => {
    const paused = closeSection(start(), 'verbal', T0 + 10_000);
    expect(activeSection(paused)).toBeNull();
    expect(waitingSection(paused)?.sectionId).toBe('analytic');
    expect(paused.status).toBe('in_progress');
    const later = T0 + 86_400_000;
    const second = startNextSection(paused, later);
    expect(activeSection(second)?.deadlineAt).toBe(later + 90_000);
    expect(startNextSection(second, later + 5)).toBe(second);
  });

  it('do ukončeného oddílu se vrátit nelze', () => {
    const second = startNextSection(closeSection(start(), 'verbal', T0 + 1), T0 + 2);
    expect(closeSection(second, 'verbal', T0 + 3)).toBe(second);
    const late = withAnswer(emptyResponse('a1', 'verbal', 'tq-1'), 'g1', 'A', T0 + 3);
    expect(responseProblem(second, late)).toMatch(/není otevřený/);
  });

  it('vypršení uzavře oddíl k termínu, ať se na něj přijde kdykoli, a další nespustí', () => {
    const a = start();
    expect(settleExpired(a, T0 + 59_999)).toBe(a);
    const settled = settleExpired(a, T0 + 9_000_000);
    expect(settled.sections[0]).toMatchObject({
      status: 'closed',
      closedBy: 'timeout',
      closedAt: T0 + 60_000,
    });
    expect(waitingSection(settled)?.sectionId).toBe('analytic');
    expect(settleExpired(settled, T0 + 99_000_000)).toBe(settled);
  });

  it('vypršení posledního oddílu pokus odevzdá automaticky a jen jednou', () => {
    const second = startNextSection(closeSection(start(), 'verbal', T0 + 1), T0 + 2);
    const done = settleExpired(second, T0 + 200_000);
    expect(done).toMatchObject({ status: 'auto_submitted', finishedAt: T0 + 90_002 });
    expect(closeSection(done, 'analytic', T0 + 300_000)).toBe(done);
  });

  it('nekonzistentní záznam neprojde validací', () => {
    const a = start();
    const moved = structuredClone(a);
    moved.sections[0]!.deadlineAt! += 60_000;
    expect(parseAttempt(moved).ok).toBe(false);
    expect(parseAttempt({ ...a, status: 'submitted', finishedAt: T0 }).ok).toBe(false);
    expect(parseAttempt({ ...a, schemaVersion: 2 }).ok).toBe(false);
    const swapped = structuredClone(a);
    swapped.sections.reverse();
    expect(parseAttempt(swapped).ok).toBe(false);
  });
});

describe('odpovědi po skupinách', () => {
  const questions = start().sections[0]!.questions;
  const [plain, grouped] = questions as [(typeof questions)[0], (typeof questions)[0]];

  it('otázka se dvěma skupinami je úplná až s oběma odpověďmi', () => {
    let r = emptyResponse('a1', 'verbal', grouped.questionId);
    expect(answerState(grouped, r)).toBe('empty');
    r = withAnswer(r, 'g2', 'F', T0);
    expect(answerState(grouped, r)).toBe('partial');
    r = withAnswer(r, 'g1', 'B', T0);
    expect(answerState(grouped, r)).toBe('answered');
    expect(r.answers).toEqual({ g1: 'B', g2: 'F' });
    r = withAnswer(r, 'g2', null, T0);
    expect(r.answers).toEqual({ g1: 'B' });
    expect(answerState(grouped, r)).toBe('partial');
  });

  it('písmeno z cizí skupiny ani neznámá skupina neprojde', () => {
    const r = (g: string, l: 'A' | 'F') =>
      responseProblem(start(), withAnswer(emptyResponse('a1', 'verbal', 'tq-2'), g, l, T0));
    expect(r('g1', 'A')).toBeNull();
    expect(r('g1', 'F')).toMatch(/není mezi možnostmi/);
    expect(r('g3', 'A')).toMatch(/není mezi možnostmi/);
  });

  it('souhrn odlišuje nezodpovězené, neúplné a označené', () => {
    const responses = new Map([
      ['tq-1', withAnswer(emptyResponse('a1', 'verbal', 'tq-1'), 'g1', 'A', T0)],
      [
        'tq-2',
        {
          ...withAnswer(emptyResponse('a1', 'verbal', 'tq-2'), 'g1', 'A', T0),
          markedForReview: true,
        },
      ],
    ]);
    const s = summarize(questions, responses);
    expect(s).toMatchObject({ total: 3, answered: 1 });
    expect(s.empty.map((q) => q.number)).toEqual([3]);
    expect(s.partial.map((q) => q.number)).toEqual([2]);
    expect(s.marked.map((q) => q.number)).toEqual([2]);
    expect(answerState(plain, responses.get('tq-1'))).toBe('answered');
  });

  it('rozhoduje čas kliknutí: před termínem projde, po termínu ne', () => {
    const at = (t: number) =>
      responseProblem(start(), withAnswer(emptyResponse('a1', 'verbal', 'tq-1'), 'g1', 'A', t));
    expect(at(T0 + 59_999)).toBeNull();
    expect(at(T0 + 60_000)).toMatch(/vypršel/);
  });
});
