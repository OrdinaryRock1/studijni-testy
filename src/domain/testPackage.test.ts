import { encodeText, packageFixture } from '../test/packageFixture';
import { pngBytes } from '../test/fixtures';
import { computeContentVersion } from './contentVersion';
import { contentFingerprint, parseTestDefinition } from './testDefinition';
import { validatePackage } from './testPackage';

const errorsOf = async (files: Map<string, Uint8Array>) => {
  const result = await validatePackage(files);
  return result.ok ? [] : result.errors;
};
const text = async (files: Map<string, Uint8Array>) => (await errorsOf(files)).join(' ');

it('platný test se společným zadáním a dvojicí odpovědí projde a JSON zůstane doslova', async () => {
  const files = await packageFixture();
  const result = await validatePackage(files);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.package.testJson).toBe(new TextDecoder().decode(files.get('test.json')));
  expect([...result.package.images.keys()].sort()).toEqual([
    'questions/q-01.png',
    'questions/q-02.png',
    'questions/q-03.png',
    'questions/text-02-03.png',
  ]);
});

it('chybějící a přebytečný soubor', async () => {
  const missing = await packageFixture();
  missing.delete('questions/q-02.png');
  expect(await text(missing)).toContain('Chybí obrázek questions/q-02.png.');

  const extra = await packageFixture();
  extra.set('poznamka.txt', encodeText('x'));
  expect(await text(extra)).toContain('poznamka.txt do testu nepatří');

  const noKey = await packageFixture();
  noKey.delete('answer-key.json');
  expect(await text(noKey)).toContain('answer-key.json');
});

it('HTML nebo SVG vydávané za obrázek a špatná přípona se odmítnou', async () => {
  const svg = await packageFixture();
  svg.set('questions/q-01.png', encodeText('<svg xmlns="http://www.w3.org/2000/svg"/>'));
  expect(await text(svg)).toContain('není obrázek');

  const jpg = await packageFixture();
  jpg.set('questions/q-01.png', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]));
  expect(await text(jpg)).toContain('neodpovídá jeho obsahu');
});

it('neúplný klíč se odmítne a chyba neprozradí odpovědi', async () => {
  const files = await packageFixture({ patchKey: (key) => delete key.answers['q-02'] });
  const errors = await text(files);
  expect(errors).toContain('Klíč nepokrývá 1 z 3 otázek.');
  expect(errors).not.toMatch(/\b[A-H]\b/);
});

it('rozbitý JSON klíče: chyba necituje obsah', async () => {
  const files = await packageFixture();
  files.set('answer-key.json', encodeText('{"answers":{"q-01":"D",,}}'));
  expect(await errorsOf(files)).toEqual(['answer-key.json není platný JSON v UTF-8.']);
});

it.each([
  [
    'jiný obrázek než v klíči',
    (f: Map<string, Uint8Array>) => f.set('questions/q-01.png', pngBytes(99)),
  ],
  [
    'jiné společné zadání',
    (f: Map<string, Uint8Array>) => f.set('questions/text-02-03.png', pngBytes(98)),
  ],
])('%s nesouhlasí s verzí obsahu', async (_name, change) => {
  const files = await packageFixture();
  change(files);
  expect(await text(files)).toContain('contentVersion');
});

it.each([
  ['bez limitu', (t: any) => delete t.sections[0].timeLimitSeconds, 'nemá časový limit'],
  ['bez bodování', (t: any) => delete t.scoring, 'nemá bodování'],
  ['vyhrazené ID', (t: any) => (t.id = 'procvicovani'), 'vyhrazené'],
  ['cesta ven', (t: any) => (t.sections[0].questions[0].image = '../q.png'), 'test.json'],
])('nespustitelný nebo nebezpečný test: %s', async (_name, patchTest, message) => {
  expect(await text(await packageFixture({ patchTest }))).toContain(message);
});

it('bez společného zadání se otisk obsahu nemění oproti dřívějšímu formátu', async () => {
  const files = await packageFixture({
    patchTest: (t) => t.sections[0].questions.forEach((q: any) => delete q.sharedImages),
  });
  files.delete('questions/text-02-03.png');
  const parsed = parseTestDefinition(JSON.parse(new TextDecoder().decode(files.get('test.json'))));
  if (!parsed.ok) throw new Error('neplatný');
  expect(contentFingerprint(parsed.data)).not.toContain('sharedImages');
  expect(await computeContentVersion(parsed.data, files)).toBe(parsed.data.contentVersion);
});
