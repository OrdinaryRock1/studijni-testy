/**
 * Obsah testů v IndexedDB. Klíč leží ve vlastním store a čte se jen při vyhodnocení odevzdaného
 * pokusu a při exportu testu; katalog ani obrazovky testu ho nenačítají.
 */
import { parseAnswerKey, type AnswerKey } from '../../domain/answerKey';
import { sniffImage, type ImageType } from '../../domain/imageType';
import type { TestPackage } from '../../domain/testPackage';
import {
  asPromise,
  openDatabase,
  runTransaction,
  StorageError,
  type OpenOptions,
} from './database';

export interface StoredTest {
  id: string;
  /** Doslovný obsah test.json. */
  testJson: string;
  addedAt: number;
}

export interface StoredImage {
  bytes: ArrayBuffer;
  type: ImageType;
}

export interface PackageData {
  testJson: string;
  keyJson: string;
  images: Map<string, Uint8Array>;
}

export interface ContentStore {
  listTests(): Promise<StoredTest[]>;
  hasTest(id: string): Promise<boolean>;
  /**
   * Uloží nebo nahradí test v jedné transakci. Pokusy a výsledky se nemění. `draftId` je koncept,
   * ze kterého test vznikl: zmizí jen spolu s úspěšným uložením.
   */
  saveTest(pkg: TestPackage, now: number, draftId?: string): Promise<void>;
  deleteTest(id: string): Promise<void>;
  loadKey(testId: string): Promise<AnswerKey>;
  loadImage(testId: string, path: string): Promise<StoredImage | null>;
  loadPackage(testId: string): Promise<PackageData | null>;
}

/** Obsah jako samostatný ArrayBuffer (ne výřez z většího, který by se uložil celý). */
export const toBuffer = (bytes: Uint8Array): ArrayBuffer => new Uint8Array(bytes).buffer;

/** Spojení se otevře při prvním použití; po chybě nebo zavření se příště zkusí znovu. */
export function contentConnection(options: Omit<OpenOptions, 'onClosed'> = {}) {
  let connection: Promise<IDBDatabase> | null = null;
  const open = () => {
    connection ??= openDatabase({ ...options, onClosed: () => (connection = null) }).catch(
      (error: unknown) => {
        connection = null;
        throw error;
      },
    );
    return connection;
  };
  return async <T>(
    stores: string[],
    mode: IDBTransactionMode,
    body: (tx: IDBTransaction) => Promise<T>,
  ) => runTransaction(await open(), stores, mode, body);
}

/** Smaže všechny záznamy indexu uvnitř běžící transakce. */
export async function deleteByIndex(
  tx: IDBTransaction,
  name: string,
  index: string,
  value: string,
) {
  const store = tx.objectStore(name);
  for (const key of await asPromise(store.index(index).getAllKeys(value)))
    await asPromise(store.delete(key));
}

export function createContentStore(options: Omit<OpenOptions, 'onClosed'> = {}): ContentStore {
  const run = contentConnection(options);

  return {
    listTests: () =>
      run(['tests'], 'readonly', async (tx) => {
        const rows: StoredTest[] = await asPromise(tx.objectStore('tests').getAll());
        return rows;
      }),

    hasTest: (id) =>
      run(['tests'], 'readonly', async (tx) => {
        return (await asPromise(tx.objectStore('tests').count(id))) > 0;
      }),

    saveTest: async (pkg, now, draftId) => {
      const id = pkg.test.id;
      const drafts = draftId ? ['drafts', 'draftImages'] : [];
      await run(['tests', 'keys', 'images', ...drafts], 'readwrite', async (tx) => {
        if (draftId) {
          await asPromise(tx.objectStore('drafts').delete(draftId));
          await deleteByIndex(tx, 'draftImages', 'draftId', draftId);
        }
        // Nejdřív smazat, ať nahrazovaný test nezabírá místo vedle nového.
        await deleteByIndex(tx, 'images', 'testId', id);
        await asPromise(tx.objectStore('tests').put({ id, testJson: pkg.testJson, addedAt: now }));
        await asPromise(tx.objectStore('keys').put({ testId: id, keyJson: pkg.keyJson }));
        for (const [path, bytes] of pkg.images)
          await asPromise(
            tx.objectStore('images').put({ testId: id, path, bytes: toBuffer(bytes) }),
          );
      });
    },

    deleteTest: async (id) => {
      await run(['tests', 'keys', 'images'], 'readwrite', async (tx) => {
        await asPromise(tx.objectStore('tests').delete(id));
        await asPromise(tx.objectStore('keys').delete(id));
        await deleteByIndex(tx, 'images', 'testId', id);
      });
    },

    loadKey: async (testId) => {
      const row = await run(['keys'], 'readonly', async (tx) => {
        const found: { keyJson: string } | undefined = await asPromise(
          tx.objectStore('keys').get(testId),
        );
        return found;
      });
      if (!row) throw new StorageError('read-failed', 'Klíč odpovědí v prohlížeči není.');
      let raw: unknown;
      try {
        raw = JSON.parse(row.keyJson.replace(/^\uFEFF/, ''));
      } catch {
        throw new StorageError('corrupt', 'Uložený klíč odpovědí je poškozený.');
      }
      const parsed = parseAnswerKey(raw);
      if (!parsed.ok) throw new StorageError('corrupt', 'Uložený klíč odpovědí je poškozený.');
      return parsed.data;
    },

    loadImage: (testId, path) =>
      run(['images'], 'readonly', async (tx) => {
        const row: { bytes: ArrayBuffer } | undefined = await asPromise(
          tx.objectStore('images').get([testId, path]),
        );
        if (!row) return null;
        const type = sniffImage(new Uint8Array(row.bytes));
        return type ? { bytes: row.bytes, type } : null;
      }),

    loadPackage: (testId) =>
      run(['tests', 'keys', 'images'], 'readonly', async (tx) => {
        const test: StoredTest | undefined = await asPromise(tx.objectStore('tests').get(testId));
        const key: { keyJson: string } | undefined = await asPromise(
          tx.objectStore('keys').get(testId),
        );
        if (!test || !key) return null;
        const rows: Array<{ path: string; bytes: ArrayBuffer }> = await asPromise(
          tx.objectStore('images').index('testId').getAll(testId),
        );
        return {
          testJson: test.testJson,
          keyJson: key.keyJson,
          images: new Map(rows.map((r) => [r.path, new Uint8Array(r.bytes)])),
        };
      }),
  };
}
