// @vitest-environment node
import { zipSync } from 'fflate';
import { LIMITS } from '../../domain/limits';
import { encodeText, packageFixture } from '../../test/packageFixture';
import { readZip, testFolder, writeZip } from './zip';

const errorsOf = (bytes: Uint8Array) => {
  const result = readZip(bytes);
  return result.ok ? '' : result.errors.join(' ');
};
const zipped = (files: Record<string, Uint8Array>, level: 0 | 6 = 6) => zipSync(files, { level });
const x = encodeText('x');

/** Přepíše pole v záznamu centrálního adresáře (první položka). */
function patchEntry(zip: Uint8Array, offset: number, value: number) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let at = 0;
  while (view.getUint32(at, true) !== 0x02014b50) at++;
  view.setUint32(at + offset, value, true);
  return zip;
}

it('zápis a čtení vrátí stejné soubory, i ze zabalené složky', async () => {
  const files = await packageFixture();
  const read = readZip(writeZip(files));
  expect(read.ok && read.files).toEqual(files);

  const nested = readZip(
    zipped(Object.fromEntries([...files].map(([p, d]) => [`slozka/${p}`, d]))),
  );
  if (!nested.ok) throw new Error(nested.errors.join());
  const folder = testFolder(nested.files);
  expect(folder.ok && folder.files).toEqual(files);
});

it('zpětná lomítka se čtou jako složky a pomocné soubory systému se přeskočí', () => {
  const read = readZip(
    zipped({
      'questions\\q-01.png': x,
      '__MACOSX/._q': x,
      'a/.DS_Store': x,
      'slozka/': x.slice(1),
    }),
  );
  expect(read.ok && [...read.files.keys()]).toEqual(['questions/q-01.png']);
});

it.each(['../test.json', 'a/../../test.json', '/etc/passwd', 'C:/x.png', '..\\x.png', 'a//b.png'])(
  'nebezpečná cesta %s se odmítne',
  (path) => {
    expect(errorsOf(zipped({ [path]: x }))).toContain('nebezpečnou cestu');
  },
);

it.each(['index.html', 'questions/q.svg', 'a.js', 'x.HTM'])('%s se odmítne', (path) => {
  expect(errorsOf(zipped({ [path]: x }))).toContain('HTML, SVG nebo skript');
});

it('dvojí jméno lišící se jen velikostí písmen', () => {
  expect(errorsOf(zipped({ 'a.png': x, 'A.png': x }))).toContain('dvakrát');
});

it('velikosti: příliš velký soubor, lživá hlavička i příliš mnoho položek', () => {
  expect(errorsOf(zipped({ 'a.png': new Uint8Array(LIMITS.imageBytes + 1) }))).toContain(
    'větší než 10 MB',
  );
  // Hlavička tvrdí 10 bajtů, data jsou milion nul.
  const liar = patchEntry(zipped({ 'a.png': new Uint8Array(1_000_000) }), 24, 10);
  expect(errorsOf(liar)).toContain('větší, než ZIP uvádí');
  const many = Object.fromEntries(
    Array.from({ length: LIMITS.zipEntries + 1 }, (_, i) => [`${i}.png`, x]),
  );
  expect(errorsOf(zipped(many, 0))).toContain('víc než 1000 položek');
});

it('celková velikost po rozbalení', () => {
  const big = new Uint8Array(9 * 1024 * 1024);
  const files = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${i}.png`, big]));
  expect(errorsOf(zipped(files))).toContain('po rozbalení větší než 100 MB');
});

it('poškozený, neúplný a cizí soubor', () => {
  const zip = zipped({ 'a.png': encodeText('abcdefgh') }, 0);
  expect(errorsOf(zip.slice(0, 20))).toContain('není ZIP nebo je neúplný');
  expect(errorsOf(encodeText('tohle není zip'))).toContain('není ZIP');
  const broken = zip.slice();
  broken[35] = broken[35]! ^ 0xff; // bajt dat: nesouhlasí kontrolní součet
  expect(errorsOf(broken)).toContain('poškozený');
});

it('ZIP bez test.json nebo s dvěma složkami', () => {
  const layouts: Array<Record<string, Uint8Array>> = [
    { 'a.png': x },
    { 'a/test.json': x, 'b/x.png': x },
  ];
  for (const files of layouts) {
    const read = readZip(zipped(files));
    if (!read.ok) throw new Error('nečitelný');
    expect(testFolder(read.files).ok).toBe(false);
  }
});
