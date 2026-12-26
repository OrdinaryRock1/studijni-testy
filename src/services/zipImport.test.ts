// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { createContentStore } from '../data/db/content';
import { QUOTA_MESSAGE } from '../data/db/database';
import { createRepository } from '../data/db/repository';
import { writeZip } from '../data/zip/zip';
import { createAttempt } from '../domain/attempt';
import { makeLocks, makeTimedTest, pngBytes } from '../test/fixtures';
import { encodeText, packageFixture, type FixtureOptions } from '../test/packageFixture';
import { RUNNING_ATTEMPT_NOTE, ZipImport, type ReplaceAnswer, type ZipServices } from './zipImport';

const asFile = (name: string, files: Map<string, Uint8Array>) =>
  new File([writeZip(files) as BlobPart], name);

const zip = async (name: string, options: FixtureOptions = {}) =>
  asFile(name, await packageFixture(options));

/** `a.zip` nese test s ID `a`. */
const zips = (...ids: string[]) =>
  Promise.all(ids.map((id) => zip(`${id}.zip`, { id, title: `Test ${id}` })));

function setup() {
  const factory = new IDBFactory();
  const clock = { now: 1000 };
  const services: ZipServices = {
    content: createContentStore({ factory }),
    repository: createRepository({ factory }),
    locks: makeLocks(),
    now: () => clock.now,
  };
  const store = new ZipImport(services);
  const ids = async () => (await services.content.listTests()).map((t) => t.id).sort();
  const statuses = () => store.getState().rows.map((r) => `${r.name} ${r.status}`);
  const run = (files: File[]) => store.start(files, async () => {})!;
  return { services, store, ids, statuses, run, clock };
}

/** Odpovídá na otázky po řadě; vrací, na co se aplikace ptala. */
function answering(store: ZipImport, ...answers: ReplaceAnswer[]) {
  const asked: string[] = [];
  store.subscribe(() => {
    const { question } = store.getState();
    if (!question) return;
    asked.push(`${question.fileName}${question.sameAs ? ` po ${question.sameAs}` : ''}`);
    const answer = answers.shift();
    if (answer) queueMicrotask(() => store.answer(answer));
  });
  return asked;
}

const REPLACE: ReplaceAnswer = { action: 'replace', all: false };
const SKIP: ReplaceAnswer = { action: 'skip', all: false };

const asked = (store: ZipImport) =>
  vi.waitFor(() => expect(store.getState().question).not.toBeNull());

const attempt = (testId: string) =>
  createAttempt(
    { ...makeTimedTest(), id: testId },
    { id: `pokus-${testId}`, mode: 'full_test', now: 1000 },
  );

afterEach(() => vi.restoreAllMocks());

it('soubory čte a ukládá jeden po druhém, seřazené podle názvu', async () => {
  const s = setup();
  const files = await zips('c', 'a', 'b');
  const log: string[] = [];
  for (const file of files) {
    const read = file.arrayBuffer.bind(file);
    vi.spyOn(file, 'arrayBuffer').mockImplementation(() => {
      log.push(`čtu ${file.name}`);
      return read();
    });
  }
  const save = s.services.content.saveTest;
  s.services.content.saveTest = async (pkg, now) => {
    await save(pkg, now);
    log.push(`uloženo ${pkg.test.id}.zip`);
  };

  await s.run(files);
  expect(log).toEqual(['a', 'b', 'c'].flatMap((id) => [`čtu ${id}.zip`, `uloženo ${id}.zip`]));
  expect(s.statuses()).toEqual(['a.zip saved', 'b.zip saved', 'c.zip saved']);
  expect(s.store.getState()).toMatchObject({ running: false, current: 3, full: false });
});

it('vadný ZIP nic neuloží a ostatní nezastaví', async () => {
  const s = setup();
  const missing = await packageFixture({ id: 'bez-obrazku' });
  missing.delete('questions/q-02.png');
  const [a, d] = await zips('a', 'd');
  const unreadable = new File(['x'], 'c.zip');
  vi.spyOn(unreadable, 'arrayBuffer').mockRejectedValue(
    new DOMException('The requested file could not be read', 'NotReadableError'),
  );

  await s.run([a!, asFile('b.zip', missing), unreadable, new File(['není zip'], 'c2.png'), d!]);

  expect(s.statuses()).toEqual([
    'a.zip saved',
    'b.zip failed',
    'c.zip failed',
    'c2.png failed',
    'd.zip saved',
  ]);
  const notes = s.store.getState().rows.map((r) => r.notes.join(' '));
  expect(notes[1]).toContain('Chybí obrázek questions/q-02.png.');
  expect(notes[2]).toBe('Soubor se nepodařilo přečíst.');
  expect(notes[3]).toContain('není ZIP');
  expect(await s.ids()).toEqual(['a', 'd']);
  expect(await s.services.content.loadImage('bez-obrazku', 'questions/q-01.png')).toBeNull();
});

it('limit velikosti platí pro každý ZIP zvlášť', async () => {
  const s = setup();
  const big = new File(['x'], 'b.zip');
  Object.defineProperty(big, 'size', { value: 111 * 1024 * 1024 });
  const read = vi.spyOn(big, 'arrayBuffer');
  await s.run([...(await zips('a')), big]);
  expect(s.statuses()).toEqual(['a.zip saved', 'b.zip failed']);
  expect(s.store.getState().rows[1]!.notes[0]).toContain('ZIP je větší než');
  expect(read).not.toHaveBeenCalled();
});

it('existující test: nahradit nebo přeskočit; výsledky zůstanou', async () => {
  const s = setup();
  await s.run(await zips('a', 'b'));
  // Pokus jednoho oddílu, kterému dávno vypršel limit, je ukončený.
  const finished = { ...makeTimedTest(), id: 'a' };
  await s.services.repository.createAttempt(
    createAttempt(finished, {
      id: 'hotovy',
      mode: 'section',
      sectionId: finished.sections[0]!.id,
      now: 1000,
    }),
  );
  s.clock.now = 10_000_000_000;
  const before = await s.services.repository.listAttempts();
  const questions = answering(s.store, REPLACE, SKIP);

  await s.run([
    await zip('a.zip', { id: 'a', title: 'Nové a' }),
    await zip('b.zip', { id: 'b', title: 'Nové b' }),
  ]);

  expect(questions).toEqual(['a.zip', 'b.zip']);
  expect(s.statuses()).toEqual(['a.zip replaced', 'b.zip skipped']);
  const stored = (await s.services.content.listTests()).map((t) => JSON.parse(t.testJson).title);
  expect(stored.sort()).toEqual(['Nové a', 'Test b']);
  expect(await s.services.repository.listAttempts()).toEqual(before);
});

it.each([
  ['replace', 'replaced'],
  ['skip', 'skipped'],
] as const)('volba „%s pro všechny“ se ptá jen jednou', async (action, status) => {
  const s = setup();
  await s.run(await zips('a', 'b', 'c'));
  const questions = answering(s.store, { action, all: true });
  await s.run([...(await zips('a', 'b', 'c')), ...(await zips('d'))]);
  expect(questions).toEqual(['a.zip']);
  expect(s.statuses()).toEqual([
    `a.zip ${status}`,
    `b.zip ${status}`,
    `c.zip ${status}`,
    'd.zip saved',
  ]);
});

it('dva ZIPy se stejným ID v jednom výběru', async () => {
  const s = setup();
  const questions = answering(s.store, REPLACE);
  await s.run([
    await zip('1.zip', { id: 'a', title: 'První' }),
    await zip('2.zip', { id: 'a', title: 'Druhý', seed: 7 }),
  ]);
  expect(questions).toEqual(['2.zip po 1.zip']);
  expect(s.statuses()).toEqual(['1.zip saved', '2.zip replaced']);
  expect(s.store.getState().rows[1]!.notes[0]).toContain('1.zip');
  expect((await s.services.content.listTests()).map((t) => JSON.parse(t.testJson).title)).toEqual([
    'Druhý',
  ]);
});

it('dva ZIPy se stejným ID: přeskočit nechá první', async () => {
  const s = setup();
  answering(s.store, SKIP);
  await s.run([
    await zip('1.zip', { id: 'a', title: 'První' }),
    await zip('2.zip', { id: 'a', title: 'Druhý' }),
  ]);
  expect(s.statuses()).toEqual(['1.zip saved', '2.zip skipped']);
  expect(s.store.getState().rows[1]!.notes[0]).toBe('Stejné ID má soubor 1.zip z tohoto výběru.');
  expect((await s.services.content.listTests()).map((t) => JSON.parse(t.testJson).title)).toEqual([
    'První',
  ]);
});

it('test s rozpracovaným pokusem se nenahradí ani volbou „pro všechny“', async () => {
  const s = setup();
  await s.run(await zips('a', 'b'));
  await s.services.repository.createAttempt(attempt('b'));
  const save = vi.spyOn(s.services.content, 'saveTest');
  const questions = answering(s.store, { action: 'replace', all: true });

  await s.run(await zips('a', 'b'));

  expect(questions).toEqual(['a.zip']);
  expect(s.statuses()).toEqual(['a.zip replaced', 'b.zip skipped']);
  expect(s.store.getState().rows[1]!.notes).toEqual([RUNNING_ATTEMPT_NOTE]);
  expect(save.mock.calls.map(([pkg]) => pkg.test.id)).toEqual(['a']);
});

it('pokus spuštěný během otázky nahrazení zastaví', async () => {
  const s = setup();
  await s.run(await zips('a'));
  const save = vi.spyOn(s.services.content, 'saveTest');
  const done = s.run(await zips('a'));
  await asked(s.store);
  await s.services.repository.createAttempt(attempt('a'));
  s.store.answer(REPLACE);
  await done;
  expect(s.statuses()).toEqual(['a.zip skipped']);
  expect(save).not.toHaveBeenCalled();
});

it('zrušení během ověřování: uložené zůstanou, ostatní se neuloží', async () => {
  const s = setup();
  const files = await zips('a', 'b', 'c');
  const read = files[1]!.arrayBuffer.bind(files[1]);
  vi.spyOn(files[1]!, 'arrayBuffer').mockImplementation(() => {
    s.store.cancel();
    return read();
  });
  const third = vi.spyOn(files[2]!, 'arrayBuffer');

  await s.run(files);

  expect(s.statuses()).toEqual(['a.zip saved', 'b.zip not-run', 'c.zip not-run']);
  expect(await s.ids()).toEqual(['a']);
  expect(third).not.toHaveBeenCalled();
  expect(s.store.getState()).toMatchObject({ cancelled: true, running: false });
});

it('zrušení z otázky nahrazení: nic se nenahradí', async () => {
  const s = setup();
  await s.run(await zips('a'));
  const save = vi.spyOn(s.services.content, 'saveTest');
  const done = s.run(await zips('a', 'b'));
  await asked(s.store);
  s.store.cancel();
  await done;
  expect(s.statuses()).toEqual(['a.zip not-run', 'b.zip not-run']);
  expect(save).not.toHaveBeenCalled();
  expect(s.store.getState().question).toBeNull();
});

it('druhé nahrávání během prvního se nespustí; souhrn jde po skončení schovat', async () => {
  const s = setup();
  const done = s.run(await zips('a'));
  expect(s.store.start(await zips('b'), async () => {})).toBeNull();
  s.store.dismiss();
  expect(s.store.getState().rows).toHaveLength(1);
  await done;
  expect(await s.ids()).toEqual(['a']);
  s.store.dismiss();
  expect(s.store.getState().rows).toEqual([]);
});

/** Plné úložiště: zápis obrázků testu `id` skončí chybou uvnitř transakce. */
function fullFor(id: string) {
  const original = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name === 'images' && (args[0] as { testId: string }).testId === id)
      throw new DOMException('plný disk', 'QuotaExceededError');
    return original.apply(this, args);
  });
}

it('dojde-li místo, nahrávání se zastaví a uložené testy zůstanou', async () => {
  const s = setup();
  const files = await zips('a', 'b', 'c');
  const third = vi.spyOn(files[2]!, 'arrayBuffer');
  fullFor('b');

  await s.run(files);

  expect(s.statuses()).toEqual(['a.zip saved', 'b.zip failed', 'c.zip not-run']);
  expect(s.store.getState().rows[1]!.notes).toEqual([QUOTA_MESSAGE]);
  expect(s.store.getState().full).toBe(true);
  expect(third).not.toHaveBeenCalled();
  expect(await s.ids()).toEqual(['a']);
});

it('dojde-li místo při nahrazování, zůstane původní test celý', async () => {
  const s = setup();
  await s.run(await zips('a'));
  const before = await s.services.content.loadPackage('a');
  fullFor('a');
  answering(s.store, REPLACE);
  const replacement = await packageFixture({ id: 'a', title: 'Jiný', seed: 5 });

  await s.run([asFile('a.zip', replacement)]);

  expect(s.statuses()).toEqual(['a.zip failed']);
  expect(await s.services.content.loadPackage('a')).toEqual(before);
});

it('důvody chyb neprozrazují správné odpovědi', async () => {
  const s = setup();
  const notOffered = await packageFixture({ id: 'a', patchKey: (k) => (k.answers['q-01'] = 'H') });
  const nonsense = await packageFixture({
    id: 'b',
    patchKey: (k) => (k.answers['q-01'] = 'TAJNE'),
  });
  const broken = await packageFixture({ id: 'c' });
  broken.set('answer-key.json', encodeText('{"answers":{"q-01":"TAJNE",,}}'));
  const changed = await packageFixture({ id: 'd' });
  changed.set('questions/q-01.png', pngBytes(50));

  await s.run([notOffered, nonsense, broken, changed].map((files, i) => asFile(`${i}.zip`, files)));

  const rows = s.store.getState().rows;
  expect(rows.map((r) => r.status)).toEqual(['failed', 'failed', 'failed', 'failed']);
  const text = rows.flatMap((r) => r.notes).join('\n');
  expect(text).not.toMatch(/TAJNE|\b[A-H]\b/);
});
