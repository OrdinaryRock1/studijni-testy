import { pngBytes } from '../test/fixtures';
import { draftWith } from '../test/draftFixture';
import {
  analyzeDraft,
  buildTestFiles,
  parseKeyText,
  parsePoints,
  parseRanges,
  recognizeFileName,
} from './draft';
import { validatePackage } from './testPackage';

it.each([
  ['01.png', { role: 'question', number: 1 }],
  ['1.jpg', { role: 'question', number: 1 }],
  ['otazka-01.png', { role: 'question', number: 1 }],
  ['Otázka_12.JPEG', { role: 'question', number: 12 }],
  ['q-07.webp', { role: 'question', number: 7 }],
  ['text_24-28.png', { role: 'shared', from: 24, to: 28 }],
  ['text-3-4_2.jpg', { role: 'shared', from: 3, to: 4 }],
])('název %s se rozpozná', (name, expected) => {
  expect(recognizeFileName(name)).toMatchObject(expected);
});

it.each([
  'Screenshot 2025-12-26 101010.png',
  'snimek.png',
  '0.png',
  'text_28-24.png',
  'text_5.png',
  '1.gif',
  '2024.png',
])('název %s se nerozpozná', (name) => {
  expect(recognizeFileName(name).role).toBe('unknown');
});

it('rozsahy a body', () => {
  expect(parseRanges('7-9, 12')).toEqual([7, 8, 9, 12]);
  expect(parseRanges('')).toEqual([]);
  expect(parseRanges('9-7')).toBeNull();
  expect(parseRanges('sedm')).toBeNull();
  expect(['1', '-1/3', '−2/3', '0', '+2', '1,0'].map(parsePoints)).toEqual([3, -1, -2, 0, 6, 3]);
  expect(['0.5', '1/2', '', 'a'].map(parsePoints)).toEqual([null, null, null, null]);
});

it('chybějící a duplicitní číslo i nerozpoznaný název brání uložení', () => {
  const draft = draftWith(['01.png', '02.png', '2.jpg', '04.png', 'obrazek.png']);
  const a = analyzeDraft(draft);
  expect(a.duplicates).toEqual([2]);
  expect(a.missing).toEqual([3]);
  expect(a.unknown.map((f) => f.name)).toEqual(['obrazek.png']);
  expect(a.problems).toEqual(
    expect.arrayContaining([
      'Chybí otázky: 3.',
      'Duplicitní čísla otázek: 2.',
      expect.stringContaining('Nerozpoznané názvy (1)'),
    ]),
  );
});

it('chybějící poslední otázka se pozná z rozsahu oddílu; překryv a otázka mimo oddíl', () => {
  const draft = draftWith(['1.png', '2.png']);
  draft.sections[0]!.to = '3';
  expect(analyzeDraft(draft).missing).toEqual([3]);
  draft.sections = [
    { title: 'A', from: '1', to: '1', minutes: '5' },
    { title: 'B', from: '1', to: '1', minutes: '5' },
  ];
  const { problems } = analyzeDraft(draft);
  expect(problems).toContain('Oddíly se překrývají u otázek 1.');
  expect(problems).toContain('Otázky nejsou v žádném oddílu: 2.');
});

it('klíč z textu: jednoduché odpovědi i dvojice „7AE“', () => {
  const draft = draftWith(['1.png', '2.png', '3.png'], { pairs: '3' });
  const { questions } = analyzeDraft(draft);
  expect(parseKeyText('1A, 2c\n3AE', questions)).toEqual({
    answers: { 1: ['A'], 2: ['C'], 3: ['A', 'E'] },
    errors: [],
  });
  expect(parseKeyText('3 EA', questions).answers).toEqual({ 3: ['A', 'E'] });
});

it.each([
  ['1E', 'není mezi možnostmi'],
  ['1AB', 'jen jedna odpověď'],
  ['3A', 'dvě odpovědi'],
  ['3AB', 'z každé skupiny'],
  ['9A', 'v testu není'],
  ['1A 1B', 'dvakrát'],
  ['1A nesmysl', 'nerozumím'],
  ['', 'žádná odpověď'],
])('chybný zápis klíče „%s“ se nepoužije', (text, message) => {
  const { questions } = analyzeDraft(draftWith(['1.png', '2.png', '3.png'], { pairs: '3' }));
  const result = parseKeyText(text, questions);
  expect(result.answers).toEqual({});
  expect(result.errors.join(' ')).toContain(message);
});

it('bez kompletního klíče test sestavit nejde', async () => {
  const draft = draftWith(['1.png', '2.png']);
  draft.answers = { f0: ['A'] };
  expect(analyzeDraft(draft).problems).toEqual(['Chybí správné odpovědi u otázek: 2.']);
  await expect(buildTestFiles(draft, new Map(), 0)).rejects.toThrow(/Chybí správné odpovědi/);
});

it('sestavený test se společným textem a dvojicí projde stejnou branou jako ZIP', async () => {
  const draft = draftWith(['1.png', '2.png', '3.png', 'text_2-3.png'], {
    pairs: '3',
    title: 'Můj zkušební test',
  });
  draft.answers = { f0: ['B'], f1: ['D'], f2: ['C', 'H'] };
  draft.scoring = { correct: '1', wrong: '-1/3', unanswered: '0', incomplete: '0' };
  const images = new Map(draft.files.map((f, i) => [f.id, pngBytes(i)]));

  const files = await buildTestFiles(draft, images, 1_700_000_000_000);
  const result = await validatePackage(files);
  expect(result.ok ? [] : result.errors).toEqual([]);
  if (!result.ok) return;
  const { test } = result.package;
  expect(test.id).toMatch(/^muj-zkusebni-test-[a-z0-9]{1,8}$/);
  const [first, second, third] = test.sections[0]!.questions;
  expect(first!.sharedImages).toBeUndefined();
  expect(second!.sharedImages).toEqual(['questions/text-02-03.png']);
  expect(third!.optionGroups).toEqual([
    { id: 'g1', options: ['A', 'B', 'C', 'D'] },
    { id: 'g2', options: ['E', 'F', 'G', 'H'] },
  ]);
  expect(test.scoring).toMatchObject({ correct: 3, wrong: -1, multiGroup: { incomplete: 0 } });
  expect(files.size).toBe(6);
});
