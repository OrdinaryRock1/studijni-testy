import { deriveStatus, type CatalogItem } from '../../domain/catalogItem';
import { parseTestDefinition } from '../../domain/testDefinition';
import type { ContentStore, StoredTest } from '../db/content';

/** Selhání celého katalogu (nedostupné úložiště). Selhání jednoho testu to není. */
export class CatalogLoadError extends Error {
  readonly details: string[];
  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'CatalogLoadError';
    this.details = details;
  }
}

const invalid = (id: string, diagnostics: string[]): CatalogItem => ({
  id,
  status: 'invalid',
  test: null,
  diagnostics,
});

function toItem({ id, testJson }: StoredTest): CatalogItem {
  let raw: unknown;
  try {
    raw = JSON.parse(testJson.replace(/^\uFEFF/, ''));
  } catch {
    return invalid(id, ['Uložená definice testu je poškozená.']);
  }
  const parsed = parseTestDefinition(raw);
  if (!parsed.ok) return invalid(id, parsed.errors);
  if (parsed.data.id !== id) return invalid(id, ['Id uloženého testu nesouhlasí.']);
  return { id, status: deriveStatus(parsed.data), test: parsed.data, diagnostics: [] };
}

/** Testy uložené v prohlížeči; poškozený se ukáže zvlášť a ostatní fungují dál. */
export async function loadCatalog(content: ContentStore): Promise<CatalogItem[]> {
  try {
    return (await content.listTests()).map(toItem);
  } catch (error) {
    throw new CatalogLoadError('Testy uložené v prohlížeči se nepodařilo načíst.', [
      error instanceof Error ? error.message : String(error),
    ]);
  }
}
