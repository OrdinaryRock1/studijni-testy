import { IDBFactory } from 'fake-indexeddb';
import {
  closeSection,
  createAttempt,
  emptyResponse,
  startNextSection,
  withAnswer,
} from '../../domain/attempt';
import { makeTimedTest } from '../../test/fixtures';
import { asPromise, MIGRATIONS, openDatabase } from './database';
import { createRepository } from './repository';

/** Smyšlený odevzdaný a rozpracovaný pokus v databázi bez časů a bez obsahu testů (verze 2). */
const T0 = 1_000_000;
const STORES = ['attempts', 'responses', 'results', 'settings'] as const;
const NAME = 'studijni-testy';

const make = (id: string) => createAttempt(makeTimedTest(), { id, mode: 'full_test', now: T0 });
const finished = () => {
  let a = closeSection(make('done'), 'verbal', T0 + 1000);
  a = startNextSection(a, T0 + 2000);
  return closeSection(a, 'analytic', T0 + 3000);
};
const rows: Record<(typeof STORES)[number], object[]> = {
  attempts: [finished(), make('running')],
  responses: [withAnswer(emptyResponse('running', 'verbal', 'tq-1'), 'g1', 'A', T0 + 10)],
  results: [],
  settings: [{ key: 'app', schemaVersion: 1, theme: 'dark', updatedAt: 5 }],
};

async function oldDatabase(factory: IDBFactory) {
  const db = await openDatabase({ factory, migrations: MIGRATIONS.slice(0, 2) });
  const tx = db.transaction([...STORES], 'readwrite');
  for (const store of STORES) for (const row of rows[store]) tx.objectStore(store).put(row);
  await new Promise((resolve) => (tx.oncomplete = resolve));
  db.close();
}

async function dump(factory: IDBFactory) {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const open = factory.open(NAME);
    open.onsuccess = () => resolve(open.result);
  });
  const found: Record<string, unknown[]> = {};
  for (const store of STORES)
    found[store] = await asPromise(db.transaction(store).objectStore(store).getAll());
  const version = db.version;
  db.close();
  return { version, rows: found };
}

it('migrace na aktuální verzi nezmění ani jeden záznam', async () => {
  const factory = new IDBFactory();
  await oldDatabase(factory);
  const before = await dump(factory);
  expect(before.version).toBe(2);

  const repository = createRepository({ factory });
  expect(await repository.listAttempts()).toMatchObject({ invalid: 0 });
  const after = await dump(factory);
  expect(after.version).toBe(MIGRATIONS.length);
  expect(after.rows).toEqual(before.rows);
  expect((await repository.loadSettings())?.theme).toBe('dark');
});

it('selhaná migrace nechá databázi v původní verzi se všemi daty', async () => {
  const factory = new IDBFactory();
  await oldDatabase(factory);
  const before = await dump(factory);
  const broken = [
    ...MIGRATIONS.slice(0, 2),
    (db: IDBDatabase) => {
      db.createObjectStore('timings');
      throw new Error('záměrná chyba');
    },
  ];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(openDatabase({ factory, migrations: broken })).rejects.toThrow(/nelze otevřít/);
  expect(await dump(factory)).toEqual(before);
  vi.restoreAllMocks();
});
