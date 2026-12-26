import { IDBFactory } from 'fake-indexeddb';
import { createRepository, type Repository } from '../data/db/repository';
import { createAttempt } from '../domain/attempt';
import { makeLocks, makeTimedTest } from '../test/fixtures';
import { ExamSession } from './examSession';

const T0 = 1_000_000;
let clock: number;
let visible: boolean;
let repository: Repository;
let session: ExamSession;

async function open(measured = true) {
  const attempt = createAttempt(makeTimedTest(), { id: 'a1', mode: 'full_test', now: T0 });
  if (!measured) delete attempt.measured;
  await repository.createAttempt(attempt);
  session = new ExamSession('a1', {
    repository,
    locks: makeLocks(),
    now: () => clock,
    isVisible: () => visible,
  });
  session.open();
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe('ready'));
}
/** Plyne čas po krocích jako v prohlížeči. */
function pass(ms: number) {
  for (let left = ms; left > 0; left -= 250) {
    clock += Math.min(250, left);
    session.tick();
  }
}
const setVisible = (value: boolean) => {
  visible = value;
  session.tick();
};
const stored = async () => Object.fromEntries((await repository.loadAttempt('a1'))!.timings);
const expectStored = (value: Record<string, number>) =>
  vi.waitFor(async () => expect(await stored()).toEqual(value));

beforeEach(() => {
  clock = T0;
  visible = true;
  repository = createRepository({ factory: new IDBFactory() });
});
afterEach(() => session.dispose());

it('počítá jen dobu, kdy je otázka zobrazená a záložka aktivní', async () => {
  await open();
  pass(3000); // nic zobrazeného
  session.show('tq-1');
  pass(2000);
  setVisible(false);
  pass(10_000);
  setVisible(true);
  pass(1000);
  session.show('tq-2');
  pass(500);
  session.show(null);
  pass(5000);
  await expectStored({ 'tq-1': 3000, 'tq-2': 500 });
});

it('mezeru po uspání nezapočítá', async () => {
  await open();
  session.show('tq-1');
  pass(1000);
  clock += 30_000;
  session.tick();
  pass(1000);
  session.dispose();
  await expectStored({ 'tq-1': 2000 });
});

it('ukončení oddílu čas zapíše a po termínu se už nepočítá', async () => {
  await open();
  session.show('tq-1');
  pass(70_000);
  await vi.waitFor(() => expect(session.getSnapshot().attempt?.sections[0]?.status).toBe('closed'));
  await expectStored({ 'tq-1': 60_000 });
});

it('u pokusu z dřívější verze se neměří vůbec', async () => {
  await open(false);
  session.show('tq-1');
  pass(8000);
  session.show('tq-2');
  await session.closeSection();
  expect(await stored()).toEqual({});
});

it('chyba zápisu času neoznačí odpovědi za neuložené a čas se zapíše příště', async () => {
  await open();
  const add = vi.spyOn(repository, 'addTimings').mockRejectedValueOnce(new Error('chyba'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  session.show('tq-1');
  pass(1000);
  session.show('tq-2');
  await vi.waitFor(() => expect(add).toHaveBeenCalled());
  expect(session.getSnapshot()).toMatchObject({ save: 'saved', saveError: null });
  pass(1000);
  session.show(null);
  await expectStored({ 'tq-1': 1000, 'tq-2': 1000 });
  vi.restoreAllMocks();
});
