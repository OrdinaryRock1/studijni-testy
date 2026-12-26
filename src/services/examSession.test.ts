import { IDBFactory } from 'fake-indexeddb';
import { createRepository, type Repository } from '../data/db/repository';
import { createAttempt } from '../domain/attempt';
import { makeLocks, makeTimedTest } from '../test/fixtures';
import { ExamSession } from './examSession';

const T0 = 1_000_000;
let clock: number;
let factory: IDBFactory;
let locks: ReturnType<typeof makeLocks>;
const sessions: ExamSession[] = [];

beforeEach(async () => {
  clock = T0;
  factory = new IDBFactory();
  locks = makeLocks();
  await createRepository({ factory }).createAttempt(
    createAttempt(makeTimedTest(), { id: 'a1', mode: 'full_test', now: T0 }),
  );
});
afterEach(() => {
  sessions.splice(0).forEach((s) => s.dispose());
});

/** Nová „záložka“: vlastní spojení s databází, společné zámky a hodiny. */
function tab(repository: Repository = createRepository({ factory })) {
  const s = new ExamSession('a1', { repository, locks, now: () => clock });
  sessions.push(s);
  s.open();
  return s;
}
const phase = (s: ExamSession, p: string) =>
  vi.waitFor(() => expect(s.getSnapshot().phase).toBe(p), { timeout: 3000 });
const saved = (s: ExamSession, state = 'saved') =>
  vi.waitFor(() => expect(s.getSnapshot()).toMatchObject({ save: state, busy: false }));
const statuses = (s: ExamSession) =>
  s.getSnapshot().attempt?.sections.map((x) => x.closedBy ?? x.status);
const stored = () => createRepository({ factory }).loadAttempt('a1');

it('obnovení: rychlé odpovědi se uloží a nová relace je načte i s označením', async () => {
  const s = tab();
  await phase(s, 'ready');
  s.answer('tq-1', 'g1', 'A');
  s.answer('tq-1', 'g1', 'C');
  s.answer('tq-2', 'g1', 'B');
  s.answer('tq-2', 'g2', 'G');
  s.toggleMark('tq-3');
  s.dispose();
  const again = tab();
  await phase(again, 'ready');
  const r = again.getSnapshot().responses;
  expect(r.get('tq-1')?.answers).toEqual({ g1: 'C' });
  expect(r.get('tq-2')?.answers).toEqual({ g1: 'B', g2: 'G' });
  expect(r.get('tq-3')).toMatchObject({ answers: {}, markedForReview: true });
  again.clearAnswer('tq-2');
  await saved(again);
  expect((await stored())?.responses.get('tq-2')?.answers).toEqual({});
});

it('uspání: první kontrola po probuzení uzavře oddíl k termínu a druhý nespustí', async () => {
  const s = tab();
  await phase(s, 'ready');
  s.answer('tq-1', 'g1', 'A');
  await saved(s);
  clock = T0 + 3_600_000;
  s.answer('tq-3', 'g1', 'B'); // klik po probuzení dřív než interval
  s.tick();
  s.tick();
  await vi.waitFor(() => expect(statuses(s)).toEqual(['timeout', 'pending']));
  const db = await stored();
  expect(db?.attempt.sections[0]?.closedAt).toBe(T0 + 60_000);
  expect([...db!.responses.keys()]).toEqual(['tq-1']);
});

it('vypršení při zavřené stránce se uzavře při otevření; pauza přežije další otevření', async () => {
  clock = T0 + 500_000;
  const s = tab();
  await phase(s, 'ready');
  expect(statuses(s)).toEqual(['timeout', 'pending']);
  s.dispose();
  clock += 86_400_000;
  const later = tab();
  await phase(later, 'ready');
  later.tick();
  expect(statuses(later)).toEqual(['timeout', 'pending']);
  await later.startNextSection();
  expect(later.getSnapshot().attempt?.sections[1]?.deadlineAt).toBe(clock + 90_000);
});

it('dvojí odevzdání najednou i po termínu změní pokus jen jednou', async () => {
  const repository = createRepository({ factory });
  const close = vi.spyOn(repository, 'closeSection');
  const s = tab(repository);
  await phase(s, 'ready');
  clock += 1000;
  await Promise.all([s.closeSection(), s.closeSection()]);
  expect(close).toHaveBeenCalledTimes(1);
  await s.startNextSection();
  clock += 1000;
  await Promise.all([s.closeSection(), s.closeSection()]);
  clock += 1e9;
  s.tick();
  await s.closeSection();
  expect((await stored())?.attempt).toMatchObject({ status: 'submitted', finishedAt: T0 + 2000 });
  expect(close).toHaveBeenCalledTimes(2);
});

it('dvě záložky: druhá čeká a po zavření první převezme uložený stav', async () => {
  const first = tab();
  await phase(first, 'ready');
  const second = tab();
  await phase(second, 'other-tab');
  second.answer('tq-1', 'g1', 'D');
  expect(second.getSnapshot().responses.size).toBe(0);
  first.answer('tq-1', 'g1', 'B');
  first.dispose();
  await phase(second, 'ready');
  expect(second.getSnapshot().responses.get('tq-1')?.answers).toEqual({ g1: 'B' });
});

it('bez Web Locks se pokus neotevře a řekne proč', () => {
  const s = new ExamSession('a1', {
    repository: createRepository({ factory }),
    locks: null,
    now: () => clock,
  });
  s.open();
  expect(s.getSnapshot()).toMatchObject({ phase: 'failed' });
  expect(s.getSnapshot().message).toMatch(/jedné záložce/);
});

describe('chyba zápisu', () => {
  it('je vidět, odpověď zůstane na obrazovce a po čase se zapíše sama', async () => {
    const repository = createRepository({ factory });
    const save = vi
      .spyOn(repository, 'saveResponse')
      .mockRejectedValueOnce(new Error('disk je plný'));
    const s = tab(repository);
    await phase(s, 'ready');
    s.answer('tq-1', 'g1', 'A');
    await saved(s, 'error');
    expect(s.getSnapshot().saveError).toContain('disk je plný');
    expect(s.getSnapshot().responses.get('tq-1')?.answers).toEqual({ g1: 'A' });
    expect(s.hasUnsaved()).toBe(true);
    s.tick();
    expect(save).toHaveBeenCalledTimes(1);
    clock += 5000;
    s.tick();
    await saved(s);
    expect(s.hasUnsaved()).toBe(false);
    expect((await stored())?.responses.size).toBe(1);
  });

  it('vypršení s neuloženou odpovědí ji uloží spolu s oddílem', async () => {
    const repository = createRepository({ factory });
    vi.spyOn(repository, 'saveResponse').mockRejectedValue(new Error('chyba'));
    const s = tab(repository);
    await phase(s, 'ready');
    s.answer('tq-1', 'g1', 'A');
    await saved(s, 'error');
    clock = T0 + 100_000;
    s.tick();
    await vi.waitFor(() => expect(statuses(s)).toEqual(['timeout', 'pending']));
    expect((await stored())?.responses.size).toBe(1);
    expect(s.getSnapshot().save).toBe('saved');
  });

  it('neúspěšné odevzdání se nevydává za hotové a zkusí se znovu', async () => {
    const repository = createRepository({ factory });
    vi.spyOn(repository, 'closeSection').mockRejectedValueOnce(new Error('chyba'));
    const s = tab(repository);
    await phase(s, 'ready');
    clock = T0 + 60_000;
    s.tick();
    await saved(s, 'error');
    expect(statuses(s)).toEqual(['active', 'pending']);
    clock += 5000;
    s.tick();
    await vi.waitFor(() => expect(statuses(s)).toEqual(['timeout', 'pending']));
    expect(s.getSnapshot().attempt?.sections[0]?.closedAt).toBe(T0 + 60_000);
  });

  it('oddíl ukončený odjinud: odpověď se nevydává za uloženou', async () => {
    const s = tab();
    await phase(s, 'ready');
    await createRepository({ factory }).closeSection('a1', 'verbal', T0 + 1, []);
    s.answer('tq-1', 'g1', 'A');
    await saved(s, 'error');
    expect(statuses(s)).toEqual(['user', 'pending']);
    expect(s.getSnapshot().responses.size).toBe(0);
  });
});
