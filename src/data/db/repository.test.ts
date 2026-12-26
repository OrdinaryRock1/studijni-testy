import { IDBFactory } from 'fake-indexeddb';
import { createAttempt, emptyResponse, withAnswer } from '../../domain/attempt';
import { makeTimedTest } from '../../test/fixtures';
import { asPromise, MIGRATIONS, openDatabase, runTransaction, StorageError } from './database';
import { createRepository, ResponseRejectedError } from './repository';

const T0 = 1_000_000;
let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
});
const repo = () => createRepository({ factory });
const attempt = (id = 'a1') => createAttempt(makeTimedTest(), { id, mode: 'full_test', now: T0 });
const answer = (questionId = 'tq-1', at = T0 + 1) =>
  withAnswer(emptyResponse('a1', 'verbal', questionId), 'g1', 'A', at);
const raw = async <T>(store: string, body: (s: IDBObjectStore) => IDBRequest<T>) => {
  const db = await openDatabase({ factory });
  const result = await runTransaction(db, [store], 'readwrite', (tx) =>
    asPromise(body(tx.objectStore(store))),
  );
  db.close();
  return result;
};

describe('migrace', () => {
  const V2 = [
    ...MIGRATIONS,
    (db: IDBDatabase, tx: IDBTransaction) => {
      db.createObjectStore('extra');
      tx.objectStore('attempts').createIndex('startedAt', 'startedAt');
    },
  ];

  it('přechod na vyšší verzi zachová data a spustí jen chybějící migrace', async () => {
    await repo().createAttempt(attempt());
    const db = await openDatabase({ factory, migrations: V2 });
    expect(db.version).toBe(MIGRATIONS.length + 1);
    expect([...db.objectStoreNames]).toContain('extra');
    const kept = await runTransaction(db, ['attempts'], 'readonly', (tx) =>
      asPromise(tx.objectStore('attempts').count()),
    );
    expect(kept).toBe(1);
    db.close();
    // Starší aplikace nad novější databází ji neotevře ani neresetuje.
    await expect(repo().listAttempts()).rejects.toMatchObject({ code: 'newer-version' });
  });

  it('databáze verze 1 (před vyhodnocením) dostane úložiště výsledků a pokus v ní zůstane', async () => {
    const old = await openDatabase({ factory, migrations: MIGRATIONS.slice(0, 1) });
    await runTransaction(old, ['attempts'], 'readwrite', (tx) =>
      asPromise(tx.objectStore('attempts').add(attempt())),
    );
    old.close();
    expect((await repo().loadAttempt(attempt().id))?.attempt).toEqual(attempt());
    expect(await repo().loadResult(attempt().id)).toBeNull();
  });

  it('chyba migrace nechá původní databázi beze změny', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await repo().createAttempt(attempt());
    const broken = [
      ...MIGRATIONS,
      (db: IDBDatabase) => {
        db.deleteObjectStore('attempts');
        throw new Error('chyba migrace');
      },
    ];
    await expect(openDatabase({ factory, migrations: broken })).rejects.toBeInstanceOf(
      StorageError,
    );
    expect((await repo().listAttempts()).attempts).toHaveLength(1);
    log.mockRestore();
  });

  it('spojení se starší verzí se pustí a při dalším použití se nahlásí novější databáze', async () => {
    const old = repo();
    await old.createAttempt(attempt());
    (await openDatabase({ factory, migrations: V2 })).close();
    await expect(old.listAttempts()).rejects.toMatchObject({ code: 'newer-version' });
  });

  it('bez IndexedDB vrátí srozumitelnou chybu', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await expect(createRepository().listAttempts()).rejects.toMatchObject({
      code: 'unavailable',
    });
    vi.unstubAllGlobals();
  });
});

describe('pokusy a odpovědi', () => {
  it('pokus i odpovědi přežijí nové otevření databáze', async () => {
    await repo().createAttempt(attempt());
    await repo().saveResponse(answer());
    const loaded = await repo().loadAttempt('a1');
    expect(loaded?.attempt).toEqual(attempt());
    expect(loaded?.responses.get('tq-1')?.answers).toEqual({ g1: 'A' });
    expect(await repo().loadAttempt('jiny')).toBeNull();
  });

  it('dvojí spuštění téhož vrátí běžící pokus, jiný režim založí nový', async () => {
    const r = repo();
    const [one, two] = await Promise.all([
      r.createAttempt(attempt('a1')),
      r.createAttempt(attempt('a2')),
    ]);
    expect(two.id).toBe(one.id);
    const section = createAttempt(makeTimedTest(), {
      id: 'a3',
      mode: 'section',
      sectionId: 'verbal',
      now: T0,
    });
    expect((await r.createAttempt(section)).id).toBe('a3');
    expect((await r.listAttempts()).attempts).toHaveLength(2);
  });

  it('odpověď po termínu nebo do ukončeného oddílu se odmítne a nezapíše', async () => {
    const r = repo();
    await r.createAttempt(attempt());
    await expect(r.saveResponse(answer('tq-1', T0 + 60_000))).rejects.toBeInstanceOf(
      ResponseRejectedError,
    );
    await r.closeSection('a1', 'verbal', T0 + 5, []);
    await expect(r.saveResponse(answer())).rejects.toBeInstanceOf(ResponseRejectedError);
    expect((await r.loadAttempt('a1'))?.responses.size).toBe(0);
  });

  it('ukončení oddílu uloží neuložené odpovědi ve stejné transakci', async () => {
    const r = repo();
    await r.createAttempt(attempt());
    await r.closeSection('a1', 'verbal', T0 + 70_000, [answer()]);
    const loaded = await r.loadAttempt('a1');
    expect(loaded?.attempt.sections[0]).toMatchObject({
      closedBy: 'timeout',
      closedAt: T0 + 60_000,
    });
    expect(loaded?.responses.size).toBe(1);
  });

  it('chyba uprostřed ukončení vrátí zpět všechno', async () => {
    const r = repo();
    await r.createAttempt(attempt());
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
    ) {
      if (this.name === 'attempts') throw new DOMException('plný disk', 'QuotaExceededError');
      put.mockRestore();
      const request = this.put(value);
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
        throw new DOMException('plný disk', 'QuotaExceededError');
      });
      return request;
    });
    await expect(r.closeSection('a1', 'verbal', T0 + 5, [answer()])).rejects.toMatchObject({
      code: 'quota',
    });
    vi.restoreAllMocks();
    const loaded = await r.loadAttempt('a1');
    expect(loaded?.attempt.sections[0]?.status).toBe('active');
    expect(loaded?.responses.size).toBe(0);
  });

  it('dvojí odevzdání z různých spojení nechá první výsledek', async () => {
    await repo().createAttempt(attempt());
    await repo().closeSection('a1', 'verbal', T0 + 5, []);
    await repo().startNextSection('a1', T0 + 10);
    const [first, second] = await Promise.all([
      repo().closeSection('a1', 'analytic', T0 + 20, []),
      repo().closeSection('a1', 'analytic', T0 + 500_000, []),
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ status: 'submitted', finishedAt: T0 + 20 });
  });

  it('poškozený záznam se oznámí a zůstane v databázi', async () => {
    await repo().createAttempt(attempt());
    await raw('attempts', (s) => s.put({ ...attempt('zly'), status: 'neznamy' }));
    expect(await repo().listAttempts()).toMatchObject({ invalid: 1, attempts: [{ id: 'a1' }] });
    await expect(repo().loadAttempt('zly')).rejects.toMatchObject({ code: 'corrupt' });
    expect(await raw('attempts', (s) => s.count())).toBe(2);
    await raw('responses', (s) => s.put({ ...answer(), answers: { g1: 'Z' } }));
    await expect(repo().loadAttempt('a1')).rejects.toMatchObject({ code: 'corrupt' });
  });

  it('nastavení: nic není null, uložené se vrátí, cizí verze je chyba', async () => {
    expect(await repo().loadSettings()).toBeNull();
    const settings = { key: 'app', schemaVersion: 1, theme: 'dark', updatedAt: 5 } as const;
    await repo().saveSettings(settings);
    expect(await repo().loadSettings()).toEqual(settings);
    await raw('settings', (s) => s.put({ ...settings, schemaVersion: 9 }));
    await expect(repo().loadSettings()).rejects.toMatchObject({ code: 'corrupt' });
  });
});
