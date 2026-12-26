import { IDBFactory } from 'fake-indexeddb';
import { createRepository, type Repository } from '../data/db/repository';
import {
  createAttempt,
  createSelectionAttempt,
  emptyResponse,
  withAnswer,
  type Attempt,
} from '../domain/attempt';
import type { CatalogItem, ValidCatalogItem } from '../domain/catalogItem';
import { knownMistakes, mistakeQuestions, questionPool, sample } from '../domain/practice';
import { groupStats, statisticsFacts, trend, weakest } from '../domain/statistics';
import type { OptionLabel, TestDefinition } from '../domain/testDefinition';
import { makeLocks, makeScoredTest, makeTimedKey } from '../test/fixtures';
import { clearHistory } from './deleteData';
import { createBackup, parseBackup, serializeBackup } from '../domain/backup';
import { evaluateFinished } from './evaluateFinished';
import { loadHistory } from './history';

/** Dva SYNTETICKÉ testy se stejnými id otázek (tak jako skutečné testy). */
const typed = (id: string): TestDefinition => {
  const test = makeScoredTest({ id, title: `SYNTETICKÝ ${id}` });
  for (const s of test.sections)
    for (const q of s.questions) q.topicId = s.id === 'verbal' ? 'doplnovani' : null;
  return test;
};
const TESTS = [typed('synthetic-timed'), typed('synthetic-second')];
const items: CatalogItem[] = TESTS.map((test) => ({
  id: test.id,
  status: 'ready',
  test,
  diagnostics: [],
}));

let repository: Repository;
let clock: number;
let loadKey: ReturnType<
  typeof vi.fn<(item: ValidCatalogItem) => Promise<ReturnType<typeof makeTimedKey>>>
>;
beforeEach(() => {
  repository = createRepository({ factory: new IDBFactory() });
  clock = 1_000_000;
  loadKey = vi.fn(async (item: ValidCatalogItem) => makeTimedKey({ testId: item.id }));
});
const services = () => ({ repository, loadKey, now: () => clock });
const history = () => loadHistory(services(), items);

type Answers = Record<string, Record<string, OptionLabel>>;
/** Správné odpovědi syntetického klíče. */
const RIGHT: Answers = {
  'tq-1': { g1: 'A' },
  'tq-2': { g1: 'B', g2: 'G' },
  'tq-3': { g1: 'C' },
  'tq-4': { g1: 'D' },
  'tq-5': { g1: 'A' },
};

async function play(attempt: Attempt, answers: Answers, finish = true) {
  await repository.createAttempt(attempt);
  let current = attempt;
  while (current.status === 'in_progress') {
    const section = current.sections.find((s) => s.status === 'active')!;
    for (const q of section.questions) {
      const chosen = answers[q.questionId];
      if (!chosen) continue;
      let response = emptyResponse(current.id, section.sectionId, q.questionId);
      for (const [group, label] of Object.entries(chosen))
        response = withAnswer(response, group, label, clock);
      await repository.saveResponse(response);
    }
    if (!finish) return current;
    clock += 1000;
    current = await repository.closeSection(current.id, section.sectionId, clock, []);
    if (current.status === 'in_progress')
      current = await repository.startNextSection(current.id, clock);
  }
  clock += 1000;
  return current;
}
const full = (id: string, test = TESTS[0]!) =>
  createAttempt(test, { id, mode: 'full_test', now: clock });

it('prázdná historie: nic není nula a klíč se nenačte', async () => {
  const h = await history();
  expect(h.entries).toEqual([]);
  expect(trend(h.entries, h.attempts, false)).toEqual([]);
  expect(statisticsFacts(h.entries, h.attempts, false)).toEqual([]);
  expect(mistakeQuestions(questionPool(items as ValidCatalogItem[]), h.entries, true)).toEqual([]);
  expect(loadKey).not.toHaveBeenCalled();
});

it('jeden pokus: body, procento, oddíly, typy a „neměřeno“', async () => {
  await play(full('a1'), { 'tq-1': { g1: 'A' }, 'tq-2': { g1: 'B' }, 'tq-4': { g1: 'A' } });
  const h = await history();
  expect(h.entries).toHaveLength(1);
  const [entry] = h.entries;
  // 1 správně (+3), 1 neúplná (0), 1 špatně (−1) třetin.
  expect(entry).toMatchObject({ points: { thirds: 2, max: 15 }, score: { correct: 1, total: 5 } });
  expect(trend(h.entries, h.attempts, true)).toMatchObject([{ percent: 20, repeated: false }]);
  const types = groupStats(
    statisticsFacts(h.entries, h.attempts, false),
    (q) => q.type,
    (q) => q.type ?? 'Bez typu',
  );
  expect(types).toMatchObject([
    { id: 'doplnovani', answered: 2, questions: 3, correct: 1, averageMs: null },
    { id: null, answered: 1, questions: 2, correct: 0 },
  ]);
  // Méně než 10 odpovědí: do nejslabších typů se nepočítá.
  expect(weakest(types)).toEqual([]);
});

it('opakovaný pokus stejného testu je označený a „jen první“ ho vynechá', async () => {
  await play(full('a1'), {});
  await play(full('a2'), RIGHT);
  await play(full('b1', TESTS[1]), RIGHT);
  const h = await history();
  expect(trend(h.entries, h.attempts, false).map((p) => p.repeated)).toEqual([false, true, false]);
  expect(trend(h.entries, h.attempts, true).map((p) => p.attemptId)).toEqual(['a1', 'b1']);
  const first = statisticsFacts(h.entries, h.attempts, true);
  expect(first).toHaveLength(10);
  expect(first.filter((q) => q.outcome === 'correct')).toHaveLength(5);
});

it('pokus po zahozeném pokusu téhož testu je taky opakovaný', async () => {
  await repository.createAttempt(full('gone'));
  await repository.abandonAttempt('gone', clock + 1);
  clock += 10;
  await play(full('a1'), RIGHT);
  const h = await history();
  expect(trend(h.entries, h.attempts, false)).toMatchObject([{ repeated: true }]);
});

it('chybné otázky přes dva testy se stejnými id a mizí až po správné odpovědi', async () => {
  const pool = questionPool(items as ValidCatalogItem[]);
  const wrong = async (includeUnanswered = false) =>
    mistakeQuestions(pool, (await history()).entries, includeUnanswered).map(
      (q) => `${q.source.testId}:${q.source.questionId}`,
    );
  await play(full('a1'), { ...RIGHT, 'tq-1': { g1: 'D' } });
  await play(full('b1', TESTS[1]), { ...RIGHT, 'tq-1': { g1: 'D' }, 'tq-3': { g1: 'A' } });
  expect(await wrong()).toEqual([
    'synthetic-timed:tq-1',
    'synthetic-second:tq-1',
    'synthetic-second:tq-3',
  ]);

  // Smíšený výběr: obě tq-1 v jednom pokusu nesmí kolidovat.
  const picked = mistakeQuestions(pool, (await history()).entries, false);
  const mixed = createSelectionAttempt(picked, {
    id: 'm1',
    mode: 'wrong_answers',
    title: 'Chybné otázky',
    now: clock,
  });
  expect(mixed.sections[0]!.questions.map((q) => q.questionId)).toEqual(['p-1', 'p-2', 'p-3']);
  // první správně, druhá špatně, třetí vynechaná
  await play(mixed, { 'p-1': { g1: 'A' }, 'p-2': { g1: 'B' } });
  expect(await wrong()).toEqual(['synthetic-second:tq-1', 'synthetic-second:tq-3']);
  const h = await history();
  expect(h.entries[0]).toMatchObject({ points: null, score: { correct: 1, total: 3 } });
  // Výběr není v trendu a opakování chyb ani ve statistikách typů.
  expect(trend(h.entries, h.attempts, false)).toHaveLength(2);
  expect(statisticsFacts(h.entries, h.attempts, false)).toHaveLength(10);
  expect((await repository.loadResult('m1'))?.outcomes).toHaveLength(3);
});

it('nezodpovězené se přidají jen na přání a nepřebijí známou odpověď', async () => {
  await play(full('a1'), { 'tq-1': { g1: 'D' }, 'tq-3': { g1: 'C' } });
  await play(full('a2'), {});
  const { wrong, unanswered } = knownMistakes((await history()).entries);
  expect([...wrong].map((k) => k.split('@')[0])).toEqual(['synthetic-timed/tq-1']);
  expect(unanswered.size).toBe(3);
});

it('klíč testu se nenačte, dokud běží smíšený pokus s jeho otázkou; platí uložené stavy', async () => {
  await play(full('a1'), { ...RIGHT, 'tq-1': { g1: 'D' } });
  await play(full('b1', TESTS[1]), RIGHT);
  await history();
  loadKey.mockClear();

  const pool = questionPool(items as ValidCatalogItem[]);
  const running = createSelectionAttempt([pool[0]!], {
    id: 'run',
    mode: 'random_practice',
    title: 'Náhodný výběr',
    now: clock,
  });
  await repository.createAttempt(running);
  const h = await history();
  expect([...h.locked.keys()]).toEqual(['synthetic-timed']);
  expect(loadKey.mock.calls.map(([item]) => item.id)).toEqual(['synthetic-second']);
  expect(h.entries.find((e) => e.attempt.id === 'a1')).toMatchObject({
    score: { correct: 4, total: 5 },
  });
});

it('výsledek z Fáze 4 bez stavů po otázkách se doplní', async () => {
  await play(full('a1'), RIGHT);
  const tally = { total: 5, correct: 5, wrong: 0, unanswered: 0, incomplete: 0, thirds: 15 };
  await repository.saveResult({
    schemaVersion: 1,
    attemptId: 'a1',
    testId: 'synthetic-timed',
    testContentVersion: 'v1',
    keyVersion: 'k1',
    scoringVersion: 'synteticke-1',
    evaluatedAt: 1,
    total: tally,
    sections: [{ sectionId: 'verbal', tally }],
  });
  await history();
  expect((await repository.loadResult('a1'))?.outcomes).toHaveLength(5);
});

it('náhodný výběr má žádaný počet, bez opakování a v původním pořadí', () => {
  const pool = [1, 2, 3, 4, 5, 6];
  let seed = 0.9;
  const picked = sample(pool, 4, () => (seed = (seed * 7.31) % 1));
  expect(new Set(picked).size).toBe(4);
  expect(picked).toEqual([...picked].sort());
  expect(sample(pool, 99, Math.random)).toEqual(pool);
});

it('náhodný výběr před prvním celým testem z něj nedělá opakovaný pokus', async () => {
  const pool = questionPool(items as ValidCatalogItem[]);
  await play(
    createSelectionAttempt([pool[0]!], {
      id: 'r1',
      mode: 'random_practice',
      title: 'Náhodný výběr',
      now: clock,
    }),
    {},
  );
  await play(full('a1'), RIGHT);
  const h = await history();
  expect(trend(h.entries, h.attempts, true)).toMatchObject([{ attemptId: 'a1', repeated: false }]);
});

it('částečný výsledek smíšeného výběru se doplní a úplný se už nepřepíše', async () => {
  const pool = questionPool(items as ValidCatalogItem[]);
  const mixed = createSelectionAttempt([pool[0]!, pool[5]!], {
    id: 'm1',
    mode: 'random_practice',
    title: 'Náhodný výběr',
    now: clock,
  });
  await play(mixed, { 'p-1': { g1: 'A' }, 'p-2': { g1: 'A' } });
  const block = createSelectionAttempt([pool[5]!], {
    id: 'run',
    mode: 'random_practice',
    title: 'Náhodný výběr',
    now: clock,
  });
  const outcomes = async () => (await repository.loadResult('m1'))?.outcomes?.length;

  await repository.createAttempt(block);
  await history();
  expect(await outcomes()).toBe(1);
  await repository.abandonAttempt('run', clock + 1);
  await history();
  expect(await outcomes()).toBe(2);
  await repository.createAttempt({ ...block, id: 'run2' });
  await history();
  expect(await outcomes()).toBe(2);
});

it('klíč se nenačte ani pro pokus, který začal během načítání', async () => {
  await play(full('a1'), RIGHT);
  await play(full('b1', TESTS[1]), RIGHT);
  const pool = questionPool(items as ValidCatalogItem[]);
  loadKey.mockImplementation(async (item) => {
    // Během prvního klíče uživatel spustí výběr z obou testů.
    if (loadKey.mock.calls.length === 1)
      await repository.createAttempt(
        createSelectionAttempt([pool[0]!, pool[5]!], {
          id: 'run',
          mode: 'random_practice',
          title: 'Náhodný výběr',
          now: clock,
        }),
      );
    return makeTimedKey({ testId: item.id });
  });
  await history();
  expect(loadKey).toHaveBeenCalledTimes(1);
});

it('smazání historie smaže i vypršelý neotevřený pokus, rozpracované nechá', async () => {
  await repository.createAttempt(
    createAttempt(TESTS[0]!, { id: 'old', mode: 'section', sectionId: 'verbal', now: clock }),
  );
  clock += 3_600_000;
  await repository.createAttempt(full('live', TESTS[1]));
  await clearHistory({ repository, locks: makeLocks(), now: () => clock });
  expect((await repository.listAttempts()).attempts.map((a) => a.id)).toEqual(['live']);
});

describe('pokus ze starší verze obsahu', () => {
  const revisions = [{ testId: 'synthetic-timed', from: 'v1', to: 'v2', changed: ['tq-5'] }];
  const newer = TESTS.map((t, i) => (i === 0 ? { ...t, contentVersion: 'v2' } : t));
  const newerItems = items.map((item, i) => ({ ...item, test: newer[i]! })) as CatalogItem[];
  const after = () => {
    loadKey.mockImplementation(async (item) =>
      makeTimedKey({ testId: item.id, testContentVersion: item.test.contentVersion }),
    );
    return loadHistory({ ...services(), revisions }, newerItems);
  };
  const wrong = (entries: Awaited<ReturnType<typeof after>>['entries']) =>
    mistakeQuestions(questionPool(newerItems as ValidCatalogItem[]), entries, false).map(
      (q) => q.source.questionId,
    );
  // tq-1 a tq-5 špatně, ostatní správně.
  const played = () => play(full('a1'), { ...RIGHT, 'tq-1': { g1: 'D' }, 'tq-5': { g1: 'D' } });

  it.each([
    ['se stavy po otázkách', false],
    ['jen se součtem (Fáze 4)', true],
  ])('uložený výsledek %s zůstává a změněná otázka se nepočítá', async (_, oldShape) => {
    await played();
    await history();
    const full1 = (await repository.loadResult('a1'))!;
    if (oldShape) {
      // Fáze 4 stavy po otázkách neukládala.
      const bare = { ...full1 };
      delete bare.outcomes;
      await repository.deleteAttempt('a1');
      await played();
      await repository.saveResult(bare);
    }
    const stored = await repository.loadResult('a1');
    const h = await after();
    const [entry] = h.entries;
    expect(entry).toMatchObject({
      outdated: true,
      points: { thirds: stored!.total.thirds },
      score: { correct: 3, total: 5 },
    });
    expect(wrong(h.entries)).toEqual(['tq-1']);
    const facts = statisticsFacts(h.entries, h.attempts, false);
    expect(facts.map((q) => q.questionId)).toEqual(['tq-1', 'tq-2', 'tq-3', 'tq-4']);
    expect(facts[0]).toMatchObject({ type: 'doplnovani', testContentVersion: 'v2' });
    expect(await repository.loadResult('a1')).toEqual(stored);
  });

  it('rozbor ukáže uložený součet a jen nezměněné otázky', async () => {
    await played();
    await history();
    const loaded = (await repository.loadAttempt('a1'))!;
    loadKey.mockImplementation(async (item) =>
      makeTimedKey({ testId: item.id, testContentVersion: item.test.contentVersion }),
    );
    const e = await evaluateFinished(
      { ...services(), revisions },
      loaded.attempt,
      loaded.responses,
      newerItems[0] as ValidCatalogItem,
    );
    expect(e).toMatchObject({ status: 'outdated', stored: { total: { total: 5, correct: 3 } } });
    expect(e.status === 'outdated' && e.evaluation!.questions.map((q) => q.questionId)).toEqual([
      'tq-1',
      'tq-2',
      'tq-3',
      'tq-4',
    ]);
  });

  it('bez záznamu o vydání se nic nedopočítá, uložený součet zůstane', async () => {
    await played();
    await history();
    const h = await loadHistory({ ...services(), revisions: [] }, newerItems);
    expect(h.entries[0]).toMatchObject({ outdated: true, score: { correct: 3, total: 5 } });
    expect(statisticsFacts(h.entries, h.attempts, false)).toEqual([]);
  });

  it.each([1, 2])('záloha verze %s: reset a import zachovají pokus', async (version) => {
    await played();
    await history();
    const before = (await after()).entries[0]!;
    const { invalid, ...data } = await repository.exportData();
    expect(invalid).toBe(0);
    const file: Record<string, unknown> = JSON.parse(serializeBackup(createBackup(data, clock)));
    expect(JSON.stringify(file)).not.toContain('outcome');
    if (version === 1) {
      file.backupSchemaVersion = 1;
      delete file.results;
    }
    const parsed = parseBackup(JSON.stringify(file));
    if (!parsed.ok) throw new Error(parsed.errors.join(' '));
    await repository.resetAll();
    await repository.importData(parsed.backup, 'merge');

    const h = await after();
    expect(h.entries[0]).toMatchObject({ outdated: true });
    expect(h.entries[0]!.questions.find((q) => q.questionId === 'tq-5')!.superseded).toBe(true);
    expect(wrong(h.entries)).toEqual(['tq-1']);
    // Verze 1 uložený výsledek neměla, takže zbývá jen přepočet nezměněných otázek.
    if (version === 2) expect(h.entries[0]!.points).toEqual(before.points);
    else expect(h.entries[0]).toMatchObject({ points: null, score: { correct: 3, total: 4 } });
  });

  it('import nepřepíše úplnější uložený výsledek', async () => {
    await played();
    await history();
    const { invalid, ...data } = await repository.exportData();
    const parsed = parseBackup(serializeBackup(createBackup(data, clock + invalid)));
    if (!parsed.ok) throw new Error(parsed.errors.join(' '));
    for (const mode of ['merge', 'replace'] as const) {
      await repository.importData(parsed.backup, mode);
      expect((await repository.loadResult('a1'))?.outcomes).toHaveLength(5);
    }
  });

  it.each(['běžící pokus', 'chyba klíče'])(
    'hlášení o starší verzi a uložený součet nezmizí: %s',
    async (problem) => {
      await played();
      await history();
      const loaded = (await repository.loadAttempt('a1'))!;
      loadKey.mockClear();
      if (problem === 'běžící pokus') await repository.createAttempt(full('run'));
      else loadKey.mockRejectedValue(new Error('síť'));
      const e = await evaluateFinished(
        { ...services(), revisions },
        loaded.attempt,
        loaded.responses,
        newerItems[0] as ValidCatalogItem,
      );
      expect(e).toMatchObject({
        status: 'outdated',
        stored: { total: { correct: 3 } },
        evaluation: null,
      });
      expect(e.status === 'outdated' && e.reason).toBeTruthy();
      expect(loadKey).toHaveBeenCalledTimes(problem === 'běžící pokus' ? 0 : 1);
    },
  );
});
