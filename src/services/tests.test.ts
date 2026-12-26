// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { createContentStore } from '../data/db/content';
import { createDraftStore } from '../data/db/drafts';
import { createRepository } from '../data/db/repository';
import { readZip, writeZip } from '../data/zip/zip';
import { createAttempt } from '../domain/attempt';
import { draftWith } from '../test/draftFixture';
import { makeLocks, makeTimedTest, pngBytes } from '../test/fixtures';
import { packageFixture } from '../test/packageFixture';
import { changeTest, exportTest, publishDraft, readTestZip, type TestServices } from './tests';
import { attemptLockName, holdLock } from './locks';

const zipBlob = async () => new Blob([writeZip(await packageFixture()) as BlobPart]);

function services() {
  const factory = new IDBFactory();
  const downloads: Array<{ name: string; data: Uint8Array }> = [];
  const value: TestServices = {
    content: createContentStore({ factory }),
    repository: createRepository({ factory }),
    locks: makeLocks(),
    now: () => 1000,
    download: (name, data) => downloads.push({ name, data: data as Uint8Array }),
  };
  return { ...value, downloads };
}

/** Rozpracovaný pokus, který patří k testu `id`. */
const running = (id: string) =>
  createAttempt({ ...makeTimedTest(), id }, { id: 'a1', mode: 'full_test', now: 1000 });

it('export, smazání a opětovné nahrání vrátí stejný test', async () => {
  const s = services();
  const read = await readTestZip(await zipBlob());
  if (!read.ok) throw new Error(read.errors.join());
  await s.content.saveTest(read.package, 1);

  expect(await exportTest(s, 'zkusebni-test')).toBe('zkusebni-test.zip');
  await s.content.deleteTest('zkusebni-test');
  expect(await s.content.listTests()).toEqual([]);

  const again = await readTestZip(new Blob([s.downloads[0]!.data as BlobPart]));
  expect(again).toEqual(read);
  const files = readZip(s.downloads[0]!.data);
  expect(files.ok && files.files).toEqual(await packageFixture());
});

it('během rozpracovaného pokusu se klíč neexportuje', async () => {
  const s = services();
  await s.repository.createAttempt(running('zkusebni-test'));
  await expect(exportTest(s, 'zkusebni-test')).rejects.toThrow(/rozpracovaný pokus/);
  expect(s.downloads).toEqual([]);
});

it('pokus otevřený v jiné záložce brání nahrazení i smazání', async () => {
  const s = services();
  await s.repository.createAttempt(running('zkusebni-test'));
  let release = () => {};
  await new Promise<void>((done) => {
    release = holdLock(s.locks!, attemptLockName('a1'), done, () => {});
  });
  const job = vi.fn(async () => {});
  await expect(changeTest(s, 'zkusebni-test', job)).rejects.toThrow(/jiné záložce/);
  expect(job).not.toHaveBeenCalled();
  release();
});

it('dojde-li místo při ukládání testu z konceptu, koncept i s obrázky zůstane', async () => {
  const factory = new IDBFactory();
  const content = createContentStore({ factory });
  const drafts = createDraftStore({ factory });
  const draft = draftWith(['1.png', '2.png']);
  draft.answers = { f0: ['A'], f1: ['B'] };
  const images = draft.files.map((f, i) => ({ id: f.id, bytes: pngBytes(i) }));
  await drafts.create({ ...draft, files: [] });
  await drafts.save(draft, images);

  // Selže až zápis obrázků testu, tedy po smazání konceptu uvnitř téže transakce.
  const original = IDBObjectStore.prototype.put;
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name === 'images') throw new DOMException('plný disk', 'QuotaExceededError');
    return original.apply(this, args);
  });
  await expect(publishDraft({ content, drafts, now: () => 1 }, draft)).rejects.toMatchObject({
    code: 'quota',
  });
  put.mockRestore();

  expect(await content.listTests()).toEqual([]);
  expect(await drafts.list()).toEqual([draft]);
  expect((await drafts.loadImages(draft.id)).size).toBe(2);
});
