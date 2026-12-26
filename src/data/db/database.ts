/**
 * Tenká vrstva nad IndexedDB: otevření s explicitními migracemi a atomické transakce.
 * Nic se nikdy nemaže ani neresetuje kvůli chybě; chyba se vrací volajícímu.
 */
export const DB_NAME = 'studijni-testy';

export type StorageErrorCode =
  | 'unavailable'
  | 'newer-version'
  | 'blocked'
  | 'write-failed'
  | 'quota'
  | 'read-failed'
  | 'corrupt';

export const QUOTA_MESSAGE =
  'V prohlížeči došlo místo, data se neuložila. Uvolněte místo na disku nebo smažte testy, které nepotřebujete, a zkuste to znovu.';

const isQuotaError = (cause: unknown): boolean =>
  typeof cause === 'object' &&
  cause !== null &&
  (cause as { name?: unknown }).name === 'QuotaExceededError';

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}

export type Migration = (db: IDBDatabase, tx: IDBTransaction) => void;

/**
 * Migrace na verzi `index + 1`. Hotová migrace se nemění, jen se přidávají další; běží v jedné
 * transakci `versionchange`, takže při chybě zůstane databáze v původní verzi.
 */
export const MIGRATIONS: readonly Migration[] = [
  (db) => {
    const attempts = db.createObjectStore('attempts', { keyPath: 'id' });
    attempts.createIndex('testId', 'testId');
    attempts.createIndex('status', 'status');
    const responses = db.createObjectStore('responses', { keyPath: ['attemptId', 'questionId'] });
    responses.createIndex('attemptId', 'attemptId');
    db.createObjectStore('settings', { keyPath: 'key' });
  },
  (db) => {
    const results = db.createObjectStore('results', { keyPath: 'attemptId' });
    results.createIndex('testId', 'testId');
  },
  // Časy na otázku. Jen přidává store; existující záznamy se nemění.
  (db) => {
    const timings = db.createObjectStore('timings', { keyPath: ['attemptId', 'questionId'] });
    timings.createIndex('attemptId', 'attemptId');
  },
  // Testy, jejich klíče a obrázky a rozepsané testy.
  (db) => {
    db.createObjectStore('tests', { keyPath: 'id' });
    db.createObjectStore('keys', { keyPath: 'testId' });
    const images = db.createObjectStore('images', { keyPath: ['testId', 'path'] });
    images.createIndex('testId', 'testId');
    db.createObjectStore('drafts', { keyPath: 'id' });
    const files = db.createObjectStore('draftImages', { keyPath: ['draftId', 'id'] });
    files.createIndex('draftId', 'draftId');
  },
];

export interface OpenOptions {
  factory?: IDBFactory;
  name?: string;
  migrations?: readonly Migration[];
  /** Jiná záložka potřebuje novější verzi databáze; spojení se už zavřelo. */
  onClosed?: () => void;
  /** Jak dlouho čekat na záložky se starší verzí. */
  blockedTimeoutMs?: number;
}

export function openDatabase(options: OpenOptions = {}): Promise<IDBDatabase> {
  const { name = DB_NAME, migrations = MIGRATIONS, onClosed, blockedTimeoutMs = 5000 } = options;
  const factory = options.factory ?? globalThis.indexedDB;
  return new Promise((resolve, reject) => {
    if (!factory) {
      reject(new StorageError('unavailable', 'Prohlížeč nepovoluje místní úložiště (IndexedDB).'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, migrations.length);
    } catch (cause) {
      reject(
        new StorageError('unavailable', 'Místní úložiště (IndexedDB) nelze otevřít.', { cause }),
      );
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abandoned = false;
    request.onblocked = () => {
      timer ??= setTimeout(() => {
        abandoned = true;
        reject(
          new StorageError(
            'blocked',
            'Aktualizaci úložiště blokuje jiná otevřená záložka aplikace. Zavřete ji a zkuste to znovu.',
          ),
        );
      }, blockedTimeoutMs);
    };
    request.onupgradeneeded = (event) => {
      const tx = request.transaction!;
      try {
        for (let v = event.oldVersion; v < migrations.length; v++)
          migrations[v]!(request.result, tx);
      } catch (error) {
        console.error('Migrace úložiště selhala.', error);
        tx.abort();
      }
    };
    request.onerror = () => {
      clearTimeout(timer);
      const cause = request.error;
      reject(
        cause?.name === 'VersionError'
          ? new StorageError(
              'newer-version',
              'Uložená data vytvořila novější verze aplikace. Obnovte stránku; data zůstala zachována.',
              { cause },
            )
          : new StorageError(
              'unavailable',
              'Místní úložiště (IndexedDB) nelze otevřít. Uložená data zůstala zachována.',
              { cause },
            ),
      );
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (abandoned) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        onClosed?.();
      };
      db.onclose = () => onClosed?.();
      resolve(db);
    };
  });
}

export const asPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * Provede `body` v jedné transakci. Slib se splní až po `complete` (data jsou zapsaná), při
 * jakékoli chybě se celá transakce vrátí zpět. V `body` se smí čekat jen na požadavky IndexedDB.
 */
export async function runTransaction<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const failed = (cause: unknown) =>
    cause instanceof StorageError
      ? cause
      : isQuotaError(cause)
        ? new StorageError('quota', QUOTA_MESSAGE, { cause })
        : mode === 'readwrite'
          ? new StorageError('write-failed', 'Zápis do místního úložiště selhal.', { cause })
          : new StorageError('read-failed', 'Čtení z místního úložiště selhalo.', { cause });
  let tx: IDBTransaction;
  try {
    tx = db.transaction(stores, mode);
  } catch (cause) {
    throw failed(cause);
  }
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => {};
  });
  done.catch(() => {});
  let result: T;
  try {
    result = await body(tx);
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // transakce už skončila
    }
    throw failed(error);
  }
  try {
    await done;
  } catch (error) {
    throw failed(error);
  }
  return result;
}
