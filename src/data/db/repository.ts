import {
  abandonAttempt,
  closeSection,
  isSelectionMode,
  parseAttempt,
  responseProblem,
  responseSchema,
  settleExpired,
  startNextSection,
  type Attempt,
  type QuestionResponse,
} from '../../domain/attempt';
import {
  attemptResultSchema,
  isSubmitted,
  parseAttemptResult,
  type AttemptResult,
} from '../../domain/evaluation';
import { formatIssues, parseVersioned } from '../../domain/parse';
import { planMerge, type UserData } from '../../domain/backup';
import {
  backupMarkerSchema,
  SETTINGS_SCHEMA_VERSION,
  settingsSchema,
  type AppSettings,
  type BackupMarker,
} from '../../domain/settings';
import { timingSchema, type QuestionTiming } from '../../domain/timing';
import {
  asPromise,
  openDatabase,
  runTransaction,
  StorageError,
  type OpenOptions,
} from './database';

export { SETTINGS_SCHEMA_VERSION, settingsSchema, type AppSettings };

/** Odpověď odmítly doménové kontroly (oddíl je ukončený nebo vypršel čas); opakování nepomůže. */
export class ResponseRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResponseRejectedError';
  }
}

export interface LoadedAttempt {
  attempt: Attempt;
  responses: Map<string, QuestionResponse>;
  /** Naměřený čas na otázku v ms; chybějící otázka = neměřeno. */
  timings: Map<string, number>;
}
export interface AttemptList {
  attempts: Attempt[];
  /** Záznamy, které neprošly validací: nemažou se, jen se oznámí. */
  invalid: number;
}

export interface Repository {
  /** Založí pokus; běží-li už stejný (test, režim, oddíly), vrátí ten běžící. */
  createAttempt(attempt: Attempt): Promise<Attempt>;
  loadAttempt(id: string): Promise<LoadedAttempt | null>;
  listAttempts(): Promise<AttemptList>;
  /** Uzavře oddíl po termínu; jinak nic nezapisuje. */
  settleExpired(id: string, now: number): Promise<Attempt>;
  startNextSection(id: string, now: number): Promise<Attempt>;
  saveResponse(response: QuestionResponse): Promise<void>;
  /** Přičte zobrazené doby; u ukončeného pokusu nezapíše nic. */
  addTimings(attemptId: string, deltas: ReadonlyMap<string, number>): Promise<void>;
  /** V jedné transakci uloží dosud neuložené odpovědi a oddíl ukončí. */
  closeSection(
    id: string,
    sectionId: string,
    now: number,
    unsaved: readonly QuestionResponse[],
  ): Promise<Attempt>;
  abandonAttempt(id: string, now: number): Promise<Attempt>;
  loadResult(attemptId: string): Promise<AttemptResult | null>;
  /**
   * Uloží výsledek odevzdaného pokusu. Existuje-li už výsledek se stejnou verzí klíče i bodování,
   * nechá ho být a vrátí ho; pokus ani odpovědi nikdy nemění.
   */
  saveResult(result: AttemptResult): Promise<AttemptResult>;
  loadSettings(): Promise<AppSettings | null>;
  saveSettings(settings: AppSettings): Promise<void>;
  /** Vše pro zálohu v jedné transakci; `invalid` = poškozené záznamy, které v ní nebudou. */
  exportData(): Promise<UserData & { invalid: number }>;
  /** Zapíše ověřenou zálohu atomicky: buď celou, nebo vůbec. */
  importData(data: UserData, mode: ImportMode): Promise<void>;
  /** Smaže pokus s odpověďmi, časy a výsledkem. */
  deleteAttempt(id: string): Promise<void>;
  /** Smaže všechny dokončené a zahozené pokusy; rozpracované a nastavení zůstanou. */
  clearHistory(now: number): Promise<void>;
  /** Úplný reset: všechna uživatelská data včetně nastavení. */
  resetAll(): Promise<void>;
  loadBackupMarker(): Promise<BackupMarker | null>;
  saveBackupMarker(marker: BackupMarker): Promise<void>;
}

export type ImportMode = 'merge' | 'replace';

const corrupt = (what: string, errors: string[]) =>
  new StorageError('corrupt', `${what} je poškozený nebo z jiné verze: ${errors.join(' ')}`);

function readAttempt(raw: unknown): Attempt {
  const parsed = parseAttempt(raw);
  if (!parsed.ok) throw corrupt('Uložený pokus', parsed.errors);
  return parsed.data;
}

const scopeOf = (a: Attempt) =>
  JSON.stringify([a.testId, a.testContentVersion, a.mode, a.sections.map((s) => s.sectionId)]);

export function createRepository(options: Omit<OpenOptions, 'onClosed'> = {}): Repository {
  let connection: Promise<IDBDatabase> | null = null;
  /** Spojení se otevře při prvním použití; po chybě nebo zavření se příště zkusí znovu. */
  const open = () => {
    connection ??= openDatabase({ ...options, onClosed: () => (connection = null) }).catch(
      (error: unknown) => {
        connection = null;
        throw error;
      },
    );
    return connection;
  };
  const run = async <T>(
    stores: string[],
    mode: IDBTransactionMode,
    body: (tx: IDBTransaction) => Promise<T>,
  ) => runTransaction(await open(), stores, mode, body);

  const getAttempt = async (tx: IDBTransaction, id: string) => {
    const raw: unknown = await asPromise(tx.objectStore('attempts').get(id));
    if (raw === undefined) throw new StorageError('read-failed', 'Pokus v úložišti není.');
    return readAttempt(raw);
  };
  /** Přechod stavu: čtení, čistá funkce a zápis v jedné transakci. Beze změny se nezapisuje. */
  const transition = (id: string, change: (a: Attempt) => Attempt) =>
    run(['attempts'], 'readwrite', async (tx) => {
      const before = await getAttempt(tx, id);
      const after = change(before);
      if (after !== before) await asPromise(tx.objectStore('attempts').put(after));
      return after;
    });

  /** Záznamy ve store s časy; starší databáze ho nemá. */
  const stores = async (...names: string[]) => {
    const db = await open();
    return names.filter((n) => db.objectStoreNames.contains(n));
  };
  const DATA_STORES = ['attempts', 'responses', 'results', 'timings'];

  /** Smaže všechny záznamy jednoho pokusu uvnitř běžící transakce. */
  const removeAttempt = async (tx: IDBTransaction, id: string) => {
    const has = (n: string) => tx.objectStoreNames.contains(n);
    await asPromise(tx.objectStore('attempts').delete(id));
    await asPromise(tx.objectStore('results').delete(id));
    for (const name of ['responses', 'timings']) {
      if (!has(name)) continue;
      const store = tx.objectStore(name);
      for (const key of await asPromise(store.index('attemptId').getAllKeys(id)))
        await asPromise(store.delete(key));
    }
  };

  const readData = async (tx: IDBTransaction): Promise<UserData & { invalid: number }> => {
    let invalid = 0;
    const rows = async <T>(name: string, parse: (raw: unknown) => T | null): Promise<T[]> => {
      if (!tx.objectStoreNames.contains(name)) return [];
      const all: unknown[] = await asPromise(tx.objectStore(name).getAll());
      return all.flatMap((raw) => {
        const value = parse(raw);
        if (value === null) invalid++;
        return value === null ? [] : [value];
      });
    };
    const attempts = await rows('attempts', (raw) => {
      const r = parseAttempt(raw);
      return r.ok ? r.data : null;
    });
    const known = new Set(attempts.map((a) => a.id));
    const responses = await rows('responses', (raw) => {
      const r = responseSchema.safeParse(raw);
      return r.success && known.has(r.data.attemptId) ? r.data : null;
    });
    const timings = await rows('timings', (raw) => {
      const r = timingSchema.safeParse(raw);
      return r.success && known.has(r.data.attemptId) ? r.data : null;
    });
    // Výsledky jsou odvozené: poškozený se jen vynechá a nepočítá se mezi ztracená data.
    const stored: unknown[] = tx.objectStoreNames.contains('results')
      ? await asPromise(tx.objectStore('results').getAll())
      : [];
    const results = stored.flatMap((row) => {
      const r = parseAttemptResult(row);
      return r.ok && known.has(r.data.attemptId) ? [r.data] : [];
    });
    const raw: unknown = await asPromise(tx.objectStore('settings').get('app'));
    let settings: AppSettings | null = null;
    if (raw !== undefined) {
      const parsed = settingsSchema.safeParse(raw);
      if (parsed.success) settings = parsed.data;
      else invalid++;
    }
    return { settings, attempts, responses, timings, results, invalid };
  };

  const writeUnits = async (tx: IDBTransaction, data: UserData, ids: ReadonlySet<string>) => {
    const put = async (name: string, rows: readonly (object | QuestionTiming)[]) => {
      if (!tx.objectStoreNames.contains(name)) return;
      for (const row of rows) await asPromise(tx.objectStore(name).put(row));
    };
    await put(
      'attempts',
      data.attempts.filter((a) => ids.has(a.id)),
    );
    await put(
      'responses',
      data.responses.filter((r) => ids.has(r.attemptId)),
    );
    await put(
      'timings',
      data.timings.filter((t) => ids.has(t.attemptId)),
    );
  };

  return {
    exportData: async () =>
      run(
        await stores('attempts', 'responses', 'timings', 'results', 'settings'),
        'readonly',
        readData,
      ),

    importData: async (data, mode) => {
      await run(await stores(...DATA_STORES, 'settings'), 'readwrite', async (tx) => {
        const local = await readData(tx);
        /** Uložený výsledek (úplnější, se stavy po otázkách) se nikdy nepřepisuje. */
        const restoreResults = async () => {
          const store = tx.objectStore('results');
          const attempts = tx.objectStore('attempts');
          for (const result of data.results) {
            const have: unknown = await asPromise(store.get(result.attemptId));
            const mine = parseAttempt(await asPromise(attempts.get(result.attemptId)));
            if (
              have === undefined &&
              mine.ok &&
              mine.data.testContentVersion === result.testContentVersion
            )
              await asPromise(store.put(result));
          }
        };
        const settings = tx.objectStore('settings');
        const current: unknown = await asPromise(settings.get('app'));
        if (mode === 'replace') {
          if (local.invalid > 0)
            throw new StorageError(
              'corrupt',
              'V prohlížeči jsou poškozené záznamy, které záloha nemůže obsahovat. Nahrazení by je smazalo, proto se neprovede. Použijte sloučení.',
            );
          // Výsledky shodných pokusů zůstanou; ostatní se po importu vyhodnotí znovu.
          const same = new Set(
            planMerge(local.attempts, data.attempts).keep.filter(
              (id) =>
                JSON.stringify(local.attempts.find((a) => a.id === id)) ===
                JSON.stringify(data.attempts.find((a) => a.id === id)),
            ),
          );
          const results = tx.objectStore('results');
          for (const key of await asPromise(results.getAllKeys()))
            if (!same.has(key as string)) await asPromise(results.delete(key));
          for (const name of ['attempts', 'responses', 'timings'])
            if (tx.objectStoreNames.contains(name)) await asPromise(tx.objectStore(name).clear());
          await writeUnits(tx, data, new Set(data.attempts.map((a) => a.id)));
          await restoreResults();
          if (data.settings) await asPromise(settings.put(data.settings));
          else await asPromise(settings.delete('app'));
          return;
        }
        const plan = planMerge(local.attempts, data.attempts);
        // Id obsazené poškozeným záznamem se nepřepisuje.
        const taken = new Set(await asPromise(tx.objectStore('attempts').getAllKeys()));
        const add = plan.add.filter((id) => !taken.has(id));
        for (const id of plan.update) await removeAttempt(tx, id);
        await writeUnits(tx, data, new Set([...add, ...plan.update]));
        await restoreResults();
        if (current === undefined && data.settings) await asPromise(settings.put(data.settings));
      });
    },

    deleteAttempt: async (id) => {
      await run(await stores(...DATA_STORES), 'readwrite', (tx) => removeAttempt(tx, id));
    },

    clearHistory: async (now) => {
      await run(await stores(...DATA_STORES), 'readwrite', async (tx) => {
        const rows: unknown[] = await asPromise(tx.objectStore('attempts').getAll());
        for (const raw of rows) {
          const parsed = parseAttempt(raw);
          // Poškozený záznam se tady nemaže, o něm uživatel v seznamu neví.
          if (parsed.ok && settleExpired(parsed.data, now).status !== 'in_progress')
            await removeAttempt(tx, parsed.data.id);
        }
      });
    },

    resetAll: async () => {
      const names = await stores(...DATA_STORES, 'settings');
      await run(names, 'readwrite', async (tx) => {
        for (const name of names) await asPromise(tx.objectStore(name).clear());
      });
    },

    loadBackupMarker: () =>
      run(['settings'], 'readonly', async (tx) => {
        const raw: unknown = await asPromise(tx.objectStore('settings').get('backup'));
        const parsed = backupMarkerSchema.safeParse(raw);
        return parsed.success ? parsed.data : null;
      }),

    saveBackupMarker: async (marker) => {
      await run(['settings'], 'readwrite', (tx) =>
        asPromise(tx.objectStore('settings').put(backupMarkerSchema.parse(marker))),
      );
    },

    createAttempt: (attempt) =>
      run(['attempts'], 'readwrite', async (tx) => {
        const store = tx.objectStore('attempts');
        // Každý výběr otázek je nový pokus, i když jiný běží.
        if (isSelectionMode(attempt.mode)) {
          await asPromise(store.add(readAttempt(attempt)));
          return attempt;
        }
        const rows: unknown[] = await asPromise(store.index('testId').getAll(attempt.testId));
        for (const raw of rows) {
          const parsed = parseAttempt(raw);
          if (!parsed.ok || parsed.data.status !== 'in_progress') continue;
          const other = settleExpired(parsed.data, attempt.startedAt);
          if (other !== parsed.data) await asPromise(store.put(other));
          if (other.status === 'in_progress' && scopeOf(other) === scopeOf(attempt)) return other;
        }
        await asPromise(store.add(readAttempt(attempt)));
        return attempt;
      }),

    loadAttempt: async (id) =>
      run(await stores('attempts', 'responses', 'timings'), 'readonly', async (tx) => {
        const raw: unknown = await asPromise(tx.objectStore('attempts').get(id));
        if (raw === undefined) return null;
        const attempt = readAttempt(raw);
        const rows: unknown[] = await asPromise(
          tx.objectStore('responses').index('attemptId').getAll(id),
        );
        const responses = new Map<string, QuestionResponse>();
        for (const row of rows) {
          const parsed = responseSchema.safeParse(row);
          if (!parsed.success) throw corrupt('Uložená odpověď', formatIssues(parsed.error));
          responses.set(parsed.data.questionId, parsed.data);
        }
        const timings = new Map<string, number>();
        if (tx.objectStoreNames.contains('timings'))
          for (const row of await asPromise(
            tx.objectStore('timings').index('attemptId').getAll(id),
          )) {
            // Poškozený čas jen chybí („neměřeno“), pokus kvůli němu nejde o otevření přijít.
            const parsed = timingSchema.safeParse(row);
            if (parsed.success) timings.set(parsed.data.questionId, parsed.data.ms);
          }
        return { attempt, responses, timings };
      }),

    addTimings: async (attemptId, deltas) => {
      await run(['attempts', 'timings'], 'readwrite', async (tx) => {
        const attempt = await getAttempt(tx, attemptId);
        if (attempt.status !== 'in_progress' || !attempt.measured) return;
        const store = tx.objectStore('timings');
        for (const [questionId, ms] of deltas) {
          const old = timingSchema.safeParse(await asPromise(store.get([attemptId, questionId])));
          await asPromise(
            store.put(
              timingSchema.parse({
                attemptId,
                questionId,
                ms: Math.round(ms) + (old.success ? old.data.ms : 0),
              }),
            ),
          );
        }
      });
    },

    listAttempts: () =>
      run(['attempts'], 'readonly', async (tx) => {
        const rows: unknown[] = await asPromise(tx.objectStore('attempts').getAll());
        const attempts: Attempt[] = [];
        let invalid = 0;
        for (const row of rows) {
          const parsed = parseAttempt(row);
          if (parsed.ok) attempts.push(parsed.data);
          else invalid++;
        }
        attempts.sort((a, b) => b.startedAt - a.startedAt);
        return { attempts, invalid };
      }),

    settleExpired: (id, now) => transition(id, (a) => settleExpired(a, now)),
    startNextSection: (id, now) => transition(id, (a) => startNextSection(a, now)),
    abandonAttempt: (id, now) => transition(id, (a) => abandonAttempt(a, now)),

    loadResult: (attemptId) =>
      run(['results'], 'readonly', async (tx) => {
        const raw: unknown = await asPromise(tx.objectStore('results').get(attemptId));
        if (raw === undefined) return null;
        const parsed = parseAttemptResult(raw);
        if (!parsed.ok) throw corrupt('Uložený výsledek', parsed.errors);
        return parsed.data;
      }),

    saveResult: (result) =>
      run(['attempts', 'results'], 'readwrite', async (tx) => {
        const attempt = await getAttempt(tx, result.attemptId);
        if (!isSubmitted(attempt) || attempt.testContentVersion !== result.testContentVersion)
          throw new StorageError('write-failed', 'Výsledek nepatří k odevzdanému pokusu.');
        const store = tx.objectStore('results');
        const old = parseAttemptResult(await asPromise(store.get(result.attemptId)));
        if (old.ok) {
          // Starší výsledek bez stavů po otázkách (nebo jen s částí) se doplní. Částečný (klíč
          // některého testu teď nejde načíst) úplnější nikdy nepřepíše.
          const extra = (result.outcomes?.length ?? 0) - (old.data.outcomes?.length ?? 0);
          const sameRules =
            old.data.keyVersion === result.keyVersion &&
            old.data.scoringVersion === result.scoringVersion;
          if (extra < 0 || (extra === 0 && sameRules)) return old.data;
        }
        await asPromise(store.put(attemptResultSchema.parse(result)));
        return result;
      }),

    async saveResponse(response) {
      let rejected: string | null = null;
      await run(['attempts', 'responses'], 'readwrite', async (tx) => {
        rejected = responseProblem(await getAttempt(tx, response.attemptId), response);
        if (rejected === null)
          await asPromise(tx.objectStore('responses').put(responseSchema.parse(response)));
      });
      if (rejected !== null) throw new ResponseRejectedError(rejected);
    },

    closeSection: (id, sectionId, now, unsaved) =>
      run(['attempts', 'responses'], 'readwrite', async (tx) => {
        const before = await getAttempt(tx, id);
        const after = closeSection(before, sectionId, now);
        if (after === before) return before;
        for (const r of unsaved)
          if (responseProblem(before, r) === null)
            await asPromise(tx.objectStore('responses').put(responseSchema.parse(r)));
        await asPromise(tx.objectStore('attempts').put(after));
        return after;
      }),

    loadSettings: () =>
      run(['settings'], 'readonly', async (tx) => {
        const raw: unknown = await asPromise(tx.objectStore('settings').get('app'));
        if (raw === undefined) return null;
        const parsed = parseVersioned(settingsSchema, raw, SETTINGS_SCHEMA_VERSION, 'Nastavení');
        if (!parsed.ok) throw corrupt('Záznam nastavení', parsed.errors);
        return parsed.data;
      }),

    saveSettings: async (settings) => {
      await run(['settings'], 'readwrite', (tx) =>
        asPromise(tx.objectStore('settings').put(settingsSchema.parse(settings))),
      );
    },
  };
}
