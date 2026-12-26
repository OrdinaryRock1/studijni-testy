/** Rozepsané testy: koncept a jeho obrázky ve vlastních storech. */
import type { Draft } from '../../domain/draft';
import { sniffImage } from '../../domain/imageType';
import { contentConnection, deleteByIndex, toBuffer, type StoredImage } from './content';
import { asPromise, type OpenOptions } from './database';

export interface NewImage {
  id: string;
  bytes: Uint8Array;
}

export interface DraftStore {
  list(): Promise<Draft[]>;
  get(id: string): Promise<Draft | null>;
  create(draft: Draft): Promise<void>;
  /**
   * Uloží koncept a nové obrázky v jedné transakci; obrázky, které už v konceptu nejsou, smaže.
   * `false` = koncept mezitím zmizel, nic se neuložilo.
   */
  save(draft: Draft, add?: readonly NewImage[]): Promise<boolean>;
  delete(id: string): Promise<void>;
  loadImage(draftId: string, fileId: string): Promise<StoredImage | null>;
  loadImages(draftId: string): Promise<Map<string, Uint8Array>>;
}

const STORES = ['drafts', 'draftImages'];

export function createDraftStore(options: Omit<OpenOptions, 'onClosed'> = {}): DraftStore {
  const run = contentConnection(options);

  return {
    list: () =>
      run(['drafts'], 'readonly', async (tx) => {
        const rows: Draft[] = await asPromise(tx.objectStore('drafts').getAll());
        return rows.sort((a, b) => b.updatedAt - a.updatedAt);
      }),

    get: (id) =>
      run(['drafts'], 'readonly', async (tx) => {
        const row: Draft | undefined = await asPromise(tx.objectStore('drafts').get(id));
        return row ?? null;
      }),

    create: async (draft) => {
      await run(['drafts'], 'readwrite', async (tx) => {
        await asPromise(tx.objectStore('drafts').add(draft));
      });
    },

    save: (draft, add = []) =>
      run(STORES, 'readwrite', async (tx) => {
        const drafts = tx.objectStore('drafts');
        if ((await asPromise(drafts.count(draft.id))) === 0) return false;
        const images = tx.objectStore('draftImages');
        const kept = new Set(draft.files.map((f) => f.id));
        for (const key of await asPromise(images.index('draftId').getAllKeys(draft.id))) {
          if (!kept.has((key as [string, string])[1])) await asPromise(images.delete(key));
        }
        for (const image of add)
          await asPromise(
            images.put({ draftId: draft.id, id: image.id, bytes: toBuffer(image.bytes) }),
          );
        await asPromise(drafts.put(draft));
        return true;
      }),

    delete: async (id) => {
      await run(STORES, 'readwrite', async (tx) => {
        await asPromise(tx.objectStore('drafts').delete(id));
        await deleteByIndex(tx, 'draftImages', 'draftId', id);
      });
    },

    loadImage: (draftId, fileId) =>
      run(['draftImages'], 'readonly', async (tx) => {
        const row: { bytes: ArrayBuffer } | undefined = await asPromise(
          tx.objectStore('draftImages').get([draftId, fileId]),
        );
        if (!row) return null;
        const type = sniffImage(new Uint8Array(row.bytes));
        return type ? { bytes: row.bytes, type } : null;
      }),

    loadImages: (draftId) =>
      run(['draftImages'], 'readonly', async (tx) => {
        const rows: Array<{ id: string; bytes: ArrayBuffer }> = await asPromise(
          tx.objectStore('draftImages').index('draftId').getAll(draftId),
        );
        return new Map(rows.map((r) => [r.id, new Uint8Array(r.bytes)]));
      }),
  };
}
