import { IDBFactory } from 'fake-indexeddb';
import {
  BACKUP_SCHEMA_VERSION,
  createBackup,
  notBackedUp,
  parseBackup,
  serializeBackup,
  type Backup,
} from '../../domain/backup';
import {
  closeSection,
  createAttempt,
  emptyResponse,
  startNextSection,
  withAnswer,
  type Attempt,
} from '../../domain/attempt';
import { makeTimedTest } from '../../test/fixtures';
import { createRepository } from './repository';

const T0 = 1_000_000;
const make = (id: string) => createAttempt(makeTimedTest(), { id, mode: 'full_test', now: T0 });
const finish = (a: Attempt) => {
  let next = closeSection(a, 'verbal', T0 + 1000);
  next = startNextSection(next, T0 + 2000);
  return closeSection(next, 'analytic', T0 + 3000);
};
const answer = (attemptId: string, label: 'A' | 'B' = 'A') =>
  withAnswer(emptyResponse(attemptId, 'verbal', 'tq-1'), 'g1', label, T0 + 10);

const repo = () => createRepository({ factory: new IDBFactory() });

/** Databáze s jedním rozpracovaným a jedním odevzdaným pokusem a nastavením. */
async function filled() {
  const r = repo();
  for (const id of ['done', 'running']) {
    await r.createAttempt({ ...make(id), id, startedAt: T0 });
    await r.saveResponse(answer(id));
    if (id === 'done') {
      await r.closeSection(id, 'verbal', T0 + 1000, []);
      await r.startNextSection(id, T0 + 2000);
      await r.closeSection(id, 'analytic', T0 + 3000, []);
    }
  }
  await r.saveSettings({ key: 'app', schemaVersion: 1, theme: 'dark', updatedAt: 5 });
  return r;
}

async function exported(r: ReturnType<typeof repo>): Promise<Backup> {
  const { invalid, ...data } = await r.exportData();
  expect(invalid).toBe(0);
  return createBackup(data, T0);
}
const parsed = (backup: unknown) => {
  const result = parseBackup(JSON.stringify(backup));
  if (!result.ok) throw new Error(result.errors.join(' '));
  return result.backup;
};
const errorsOf = (text: string) => {
  const result = parseBackup(text);
  expect(result.ok).toBe(false);
  return result.ok ? '' : result.errors.join(' ');
};

describe('záloha tam a zpět', () => {
  it('zachová pokusy, odpovědi i nastavení a neobsahuje klíč ani stavy po otázkách', async () => {
    const source = await filled();
    const backup = await exported(source);
    const text = serializeBackup(backup);
    expect(text).not.toMatch(/outcome|answerKey/);
    const target = repo();
    await target.importData(parsed(JSON.parse(text)), 'replace');
    expect(await exported(target)).toEqual(backup);
    expect(backup.attempts).toHaveLength(2);
    expect(backup.settings?.theme).toBe('dark');
  });

  it('prázdná historie: export i import projdou', async () => {
    const backup = await exported(repo());
    expect(backup).toMatchObject({ settings: null, attempts: [], responses: [], timings: [] });
    const target = repo();
    await target.importData(parsed(backup), 'merge');
    await target.importData(parsed(backup), 'replace');
    expect((await target.listAttempts()).attempts).toEqual([]);
  });
});

describe('ověření souboru', () => {
  let good: Backup;
  beforeAll(async () => {
    good = await exported(await filled());
  });

  it('poškozený, cizí a novější soubor odmítne', () => {
    const text = serializeBackup(good);
    expect(errorsOf(text.slice(0, -10))).toMatch(/JSON/);
    expect(errorsOf('{"tests":[]}')).toMatch(/není záloha/);
    expect(
      errorsOf(JSON.stringify({ ...good, backupSchemaVersion: BACKUP_SCHEMA_VERSION + 1 })),
    ).toMatch(/novější verze/);
    expect(
      errorsOf(JSON.stringify({ ...good, attempts: [{ ...good.attempts[0], x: 1 }] })),
    ).toMatch(/Pokus 1/);
    expect(
      errorsOf(JSON.stringify({ ...good, attempts: [{ ...good.attempts[0], schemaVersion: 9 }] })),
    ).toMatch(/nepodporovaná verze/);
  });

  it('odmítne duplicity, osiřelé a nemožné odpovědi', () => {
    const [r] = good.responses;
    for (const responses of [
      [r, r],
      [{ ...r, attemptId: 'jiny' }],
      [{ ...r, answers: { g1: 'H' } }],
      [{ ...r, answers: { g9: 'A' } }],
    ])
      expect(errorsOf(JSON.stringify({ ...good, responses }))).toMatch(/Odpověď/);
    expect(
      errorsOf(JSON.stringify({ ...good, attempts: [good.attempts[0], good.attempts[0]] })),
    ).toMatch(/opakované id/);
  });
});

describe('sloučení a nahrazení', () => {
  it('sloučení nedělá duplicity a místní verzi nechá být', async () => {
    const target = await filled();
    const backup = await exported(target);
    await target.saveResponse(answer('running', 'B'));
    await target.importData(parsed(backup), 'merge');
    await target.importData(parsed(backup), 'merge');
    expect((await target.listAttempts()).attempts).toHaveLength(2);
    expect((await target.loadAttempt('running'))?.responses.get('tq-1')?.answers).toEqual({
      g1: 'B',
    });
  });

  it('odevzdaný pokus ze zálohy nahradí rozpracovaný jako celek, obráceně nikdy', async () => {
    const running = await filled();
    const old = await exported(running);
    const newer: Backup = {
      ...old,
      attempts: old.attempts.map((a) => (a.id === 'running' ? finish(a) : a)),
      responses: old.responses.map((r) =>
        r.attemptId === 'running' ? { ...r, answers: { g1: 'B' as const } } : r,
      ),
    };
    await running.importData(parsed(newer), 'merge');
    const loaded = await running.loadAttempt('running');
    expect(loaded?.attempt.status).toBe('submitted');
    expect(loaded?.responses.get('tq-1')?.answers).toEqual({ g1: 'B' });
    await running.importData(parsed(old), 'merge');
    expect((await running.loadAttempt('running'))?.attempt.status).toBe('submitted');
  });

  it('sloučení nepřepíše místní nastavení, nahrazení ano', async () => {
    const backup = await exported(await filled());
    const target = repo();
    await target.saveSettings({ key: 'app', schemaVersion: 1, theme: 'light', updatedAt: 9 });
    await target.createAttempt(make('mine'));
    await target.importData(parsed(backup), 'merge');
    expect((await target.loadSettings())?.theme).toBe('light');
    expect((await target.listAttempts()).attempts).toHaveLength(3);
    await target.importData(parsed(backup), 'replace');
    expect((await target.loadSettings())?.theme).toBe('dark');
    expect((await target.listAttempts()).attempts.map((a) => a.id).sort()).toEqual([
      'done',
      'running',
    ]);
  });

  it('zápis je atomický: selhání uprostřed nic nezmění', async () => {
    const target = await filled();
    const before = await exported(target);
    const broken = structuredClone(before);
    broken.attempts = [make('new')];
    // Funkci nejde do IndexedDB uložit, takže zápis selže až po smazání a zápisu pokusu.
    broken.responses = [{ ...answer('new'), bad: () => 0 } as never];
    await expect(target.importData(broken, 'replace')).rejects.toThrow(/Zápis/);
    await expect(target.importData(broken, 'merge')).rejects.toThrow(/Zápis/);
    expect(await exported(target)).toEqual(before);
  });

  it('s poškozeným záznamem nahrazení odmítne a nic nesmaže', async () => {
    const factory = new IDBFactory();
    const target = createRepository({ factory });
    await target.createAttempt(make('ok'));
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = factory.open('studijni-testy');
      open.onsuccess = () => resolve(open.result);
    });
    await new Promise((resolve) => {
      const tx = db.transaction('attempts', 'readwrite');
      tx.objectStore('attempts').put({ id: 'broken', schemaVersion: 1 });
      tx.oncomplete = resolve;
    });
    const backup = parsed(
      createBackup(await target.exportData().then(({ invalid, ...d }) => d), T0),
    );
    await expect(target.importData(backup, 'replace')).rejects.toThrow(/poškozené/);
    expect(await target.listAttempts()).toMatchObject({ invalid: 1 });
  });
});

describe('mazání', () => {
  it('jeden pokus, historie a úplný reset jsou oddělené', async () => {
    const r = await filled();
    await r.clearHistory(Date.now());
    expect((await r.listAttempts()).attempts.map((a) => a.id)).toEqual(['running']);
    expect((await r.loadSettings())?.theme).toBe('dark');
    await r.deleteAttempt('running');
    expect((await r.exportData()).responses).toEqual([]);
    const full = await filled();
    await full.resetAll();
    expect(await full.exportData()).toMatchObject({ settings: null, attempts: [], responses: [] });
  });
});

it('připomenutí počítá jen dokončené pokusy mimo zálohu', () => {
  const done = ['a', 'b', 'c'].map((id) => finish(make(id)));
  expect(notBackedUp([...done, make('x')], ['a'])).toBe(2);
});
