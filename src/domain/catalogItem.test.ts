import { makeSyntheticTest } from '../test/fixtures';
import {
  NO_FILTERS,
  UNSPECIFIED_KEY,
  collectFilterOptions,
  filterAndSort,
  type CatalogItem,
} from './catalogItem';
import type { TestDefinition } from './testDefinition';

function item(id: string, patch: (t: TestDefinition) => void = () => {}): CatalogItem {
  const test = makeSyntheticTest({ id, title: `Test ${id}` });
  patch(test);
  return { id, status: 'ready', test, diagnostics: [] };
}
const bad = (id: string): CatalogItem => ({
  id,
  status: 'invalid',
  test: null,
  diagnostics: ['chyba'],
});

const items = [
  item('a', (t) => {
    t.metadata.date = '2024-05';
    t.metadata.dateLabel = 'Květen 2024';
    t.metadata.variant = 'A';
  }),
  item('b', (t) => {
    t.metadata.date = '2025-01';
    t.metadata.dateLabel = 'Leden 2025';
    t.metadata.variant = 'B';
  }),
  item('c'), // bez data a varianty
  item('d', (t) => {
    t.sections = t.sections.slice(0, 1);
    t.metadata.dateLabel = 'Květen 2024';
  }),
  bad('e'),
];

describe('collectFilterOptions', () => {
  it('odvodí možnosti z dat a řadí „Neuvedeno“ na konec', () => {
    const o = collectFilterOptions(items);
    expect(o.dates.map((d) => d.label)).toEqual(
      ['Květen 2024', 'Leden 2025'].sort((x, y) => x.localeCompare(y, 'cs')).concat('Neuvedeno'),
    );
    expect(o.variants.at(-1)).toEqual({ value: UNSPECIFIED_KEY, label: 'Neuvedeno' });
    expect(o.sections.map((s) => s.value)).toEqual(['synthetic-section-a', 'synthetic-section-b']);
  });
  it('nevytváří možnosti z nevalidních testů', () => {
    expect(collectFilterOptions([bad('x')])).toEqual({ dates: [], variants: [], sections: [] });
  });
});

describe('filterAndSort', () => {
  it('bez filtrů vrátí všechny validní, nejnovější první, bez data na konci', () => {
    const { valid } = filterAndSort(items, NO_FILTERS);
    expect(valid.map((i) => i.id)).toEqual(['b', 'a', 'c', 'd']);
  });
  it('filtr data včetně „Neuvedeno“', () => {
    expect(
      filterAndSort(items, { ...NO_FILTERS, date: 'Květen 2024' }).valid.map((i) => i.id),
    ).toEqual(['a', 'd']);
    expect(
      filterAndSort(items, { ...NO_FILTERS, date: UNSPECIFIED_KEY }).valid.map((i) => i.id),
    ).toEqual(['c']);
  });
  it('filtr varianty a dostupnosti oddílu', () => {
    expect(filterAndSort(items, { ...NO_FILTERS, variant: 'B' }).valid.map((i) => i.id)).toEqual([
      'b',
    ]);
    expect(
      filterAndSort(items, { ...NO_FILTERS, section: 'synthetic-section-b' }).valid.map(
        (i) => i.id,
      ),
    ).toEqual(['b', 'a', 'c']);
  });
  it('oddíl bez otázek se nepočítá jako dostupný', () => {
    const t = item('z', (x) => {
      x.sections[1]!.questions = [];
    });
    expect(filterAndSort([t], { ...NO_FILTERS, section: 'synthetic-section-b' }).valid).toEqual([]);
  });
  it('nevalidní testy se nikdy neodfiltrují', () => {
    expect(filterAndSort(items, { ...NO_FILTERS, variant: 'B' }).invalid.map((i) => i.id)).toEqual([
      'e',
    ]);
  });
});
