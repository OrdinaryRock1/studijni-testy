import { IDBFactory } from 'fake-indexeddb';
import { createAttempt } from '../../domain/attempt';
import { validatePackage } from '../../domain/testPackage';
import { makeTimedTest } from '../../test/fixtures';
import { packageFixture, type FixtureOptions } from '../../test/packageFixture';
import { loadCatalog } from '../catalog/loadCatalog';
import { createContentStore } from './content';
import { createRepository } from './repository';

const pkg = async (options?: FixtureOptions) => {
  const result = await validatePackage(await packageFixture(options));
  if (!result.ok) throw new Error(result.errors.join(' '));
  return result.package;
};

it('uloží test, vrátí katalog, klíč, obrázky i celý balíček', async () => {
  const content = createContentStore({ factory: new IDBFactory() });
  expect(await loadCatalog(content)).toEqual([]);
  const test = await pkg();
  await content.saveTest(test, 1);

  expect(await content.hasTest('zkusebni-test')).toBe(true);
  expect(await loadCatalog(content)).toMatchObject([{ id: 'zkusebni-test', status: 'ready' }]);
  expect((await content.loadKey('zkusebni-test')).keyVersion).toBe('k1');
  expect((await content.loadImage('zkusebni-test', 'questions/q-01.png'))?.type).toBe('png');
  const stored = await content.loadPackage('zkusebni-test');
  expect(stored?.testJson).toBe(test.testJson);
  expect(stored?.keyJson).toBe(test.keyJson);
  expect(stored?.images).toEqual(test.images);
});

it('nahrazení vymění obsah, smazání ho odstraní a pokusy zůstanou', async () => {
  const factory = new IDBFactory();
  const content = createContentStore({ factory });
  const repository = createRepository({ factory });
  await repository.createAttempt(
    createAttempt(makeTimedTest(), { id: 'a1', mode: 'full_test', now: 1 }),
  );
  await content.saveTest(await pkg(), 1);
  await content.saveTest(await pkg({ id: 'druhy' }), 2);
  const replaced = await pkg({
    seed: 10,
    patchTest: (t) => t.sections[0].questions.splice(1),
    patchKey: (k) => (k.answers = { 'q-01': 'A' }),
  }).catch(() => null);
  // Zkrácený test má navíc nepoužité obrázky, proto ho brána odmítne.
  expect(replaced).toBeNull();
  await content.saveTest(await pkg({ seed: 10 }), 3);
  expect((await content.loadPackage('zkusebni-test'))?.images.size).toBe(4);

  await content.deleteTest('zkusebni-test');
  expect(await content.hasTest('zkusebni-test')).toBe(false);
  expect(await content.loadImage('zkusebni-test', 'questions/q-01.png')).toBeNull();
  await expect(content.loadKey('zkusebni-test')).rejects.toThrow(/není/);
  expect((await content.loadPackage('druhy'))?.images.size).toBe(4);
  expect((await repository.listAttempts()).attempts).toHaveLength(1);
});

it('plný disk: srozumitelná chyba a původní test zůstane celý', async () => {
  const content = createContentStore({ factory: new IDBFactory() });
  await content.saveTest(await pkg(), 1);
  const before = await content.loadPackage('zkusebni-test');
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new DOMException('plný disk', 'QuotaExceededError');
  });
  await expect(content.saveTest(await pkg({ seed: 5 }), 2)).rejects.toMatchObject({
    code: 'quota',
    message: expect.stringContaining('došlo místo'),
  });
  put.mockRestore();
  expect(await content.loadPackage('zkusebni-test')).toEqual(before);
});
