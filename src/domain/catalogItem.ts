import type { TestDefinition } from './testDefinition';
import { countQuestions, flattenQuestions } from './testDefinition';

/**
 * Výsledek načtení jednoho záznamu katalogu.
 *  - `ready`: validní, obsahuje alespoň jednu otázku a metadata jsou ověřená (`metadata.verified`),
 *  - `upcoming`: validní, ale bez otázek nebo s neověřenými metadaty (v běžném režimu nelze spustit),
 *  - `invalid`: nepodařilo se načíst nebo neprošel validací; `diagnostics` říká proč.
 */
export type CatalogItem =
  | {
      id: string;
      status: 'ready' | 'upcoming';
      test: TestDefinition;
      diagnostics: string[];
    }
  | {
      id: string;
      status: 'invalid';
      test: null;
      diagnostics: string[];
    };

export type ValidCatalogItem = Extract<CatalogItem, { test: TestDefinition }>;

/** Obrázek uložený u testu. */
export interface ImageRef {
  testId: string;
  path: string;
  /** Společné zadání nad otázkou. */
  shared: boolean;
}

/** Obrázky otázky v pořadí zobrazení: nejdřív společné zadání, pak otázka. */
export function questionImages(item: ValidCatalogItem, questionId: string): ImageRef[] {
  const found = flattenQuestions(item.test).find((f) => f.question.id === questionId);
  if (!found) return [];
  const ref = (path: string, shared: boolean) => ({
    testId: item.id,
    path: path.replace(/^\.\//, ''),
    shared,
  });
  return [
    ...(found.question.sharedImages ?? []).map((p) => ref(p, true)),
    ref(found.question.image, false),
  ];
}

export function isValid(item: CatalogItem): item is ValidCatalogItem {
  return item.status !== 'invalid';
}

/**
 * Test s neověřenými metadaty (`metadata.verified: false`) se v běžném režimu nesmí spustit,
 * ani když má otázky: zobrazí se jako „Připravuje se“. Případný vývojářský náhled musí být
 * zřetelně odlišený od běžného testování (Fáze 3).
 */
export function deriveStatus(test: TestDefinition): 'ready' | 'upcoming' {
  return countQuestions(test) > 0 && test.metadata.verified ? 'ready' : 'upcoming';
}

/** Proč test není připravený ke spuštění (jen pro `upcoming`). */
export function upcomingReason(test: TestDefinition): 'no-questions' | 'unverified-metadata' {
  return countQuestions(test) === 0 ? 'no-questions' : 'unverified-metadata';
}

/* ---------------------------- filtry a řazení ---------------------------- */

export const UNSPECIFIED = 'Neuvedeno';
/** Hodnota filtru „neuvedeno“ (test nemá daný údaj). */
export const UNSPECIFIED_KEY = '__unspecified__';

export interface CatalogFilters {
  /** `null` = bez filtru. */
  date: string | null;
  variant: string | null;
  /** id oddílu, který musí test obsahovat (alespoň s jednou otázkou). */
  section: string | null;
}

export const NO_FILTERS: CatalogFilters = { date: null, variant: null, section: null };

export interface FilterOption {
  value: string;
  label: string;
}

export function dateKey(test: TestDefinition): string {
  return test.metadata.dateLabel ?? test.metadata.date ?? UNSPECIFIED_KEY;
}

export function variantKey(test: TestDefinition): string {
  return test.metadata.variant ?? UNSPECIFIED_KEY;
}

function withUnspecifiedLast(options: FilterOption[]): FilterOption[] {
  const known = options
    .filter((o) => o.value !== UNSPECIFIED_KEY)
    .sort((a, b) => a.label.localeCompare(b.label, 'cs'));
  const unspecified = options.filter((o) => o.value === UNSPECIFIED_KEY);
  return [...known, ...unspecified];
}

export interface FilterOptions {
  dates: FilterOption[];
  variants: FilterOption[];
  sections: FilterOption[];
}

/** Možnosti filtrů se odvozují výhradně z načtených dat. */
export function collectFilterOptions(items: readonly CatalogItem[]): FilterOptions {
  const dates = new Map<string, string>();
  const variants = new Map<string, string>();
  const sections = new Map<string, string>();
  for (const item of items) {
    if (!isValid(item)) continue;
    const dk = dateKey(item.test);
    dates.set(dk, dk === UNSPECIFIED_KEY ? UNSPECIFIED : dk);
    const vk = variantKey(item.test);
    variants.set(vk, vk === UNSPECIFIED_KEY ? UNSPECIFIED : vk);
    for (const section of item.test.sections) {
      if (section.questions.length > 0) sections.set(section.id, section.title);
    }
  }
  const toOptions = (m: Map<string, string>) =>
    withUnspecifiedLast([...m].map(([value, label]) => ({ value, label })));
  return { dates: toOptions(dates), variants: toOptions(variants), sections: toOptions(sections) };
}

export function matchesFilters(item: ValidCatalogItem, filters: CatalogFilters): boolean {
  if (filters.date !== null && dateKey(item.test) !== filters.date) return false;
  if (filters.variant !== null && variantKey(item.test) !== filters.variant) return false;
  if (
    filters.section !== null &&
    !item.test.sections.some((s) => s.id === filters.section && s.questions.length > 0)
  ) {
    return false;
  }
  return true;
}

/** Nejnovější první; testy bez data na konci, mezi sebou podle názvu. */
export function compareItems(a: ValidCatalogItem, b: ValidCatalogItem): number {
  const da = a.test.metadata.date;
  const db = b.test.metadata.date;
  if (da && db && da !== db) return da < db ? 1 : -1;
  if (da && !db) return -1;
  if (!da && db) return 1;
  return a.test.title.localeCompare(b.test.title, 'cs');
}

export function filterAndSort(
  items: readonly CatalogItem[],
  filters: CatalogFilters,
): { valid: ValidCatalogItem[]; invalid: CatalogItem[] } {
  const valid = items
    .filter(isValid)
    .filter((i) => matchesFilters(i, filters))
    .sort(compareItems);
  // Nedostupné testy se nikdy nefiltrují pryč: diagnostika nesmí zmizet.
  const invalid = items.filter((i) => !isValid(i));
  return { valid, invalid };
}
