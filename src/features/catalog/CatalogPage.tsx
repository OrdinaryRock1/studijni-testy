import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import { Badge, Button, EmptyState, ErrorState, LoadingState, Panel } from '../../components/ui';
import {
  NO_FILTERS,
  UNSPECIFIED,
  collectFilterOptions,
  filterAndSort,
  type CatalogFilters,
  type CatalogItem,
  type FilterOption,
  type ValidCatalogItem,
} from '../../domain/catalogItem';
import { countQuestions } from '../../domain/testDefinition';
import { useCatalog } from '../../hooks/useCatalog';
import { usePageTitle } from '../../hooks/usePageTitle';
import { pluralQuestions } from '../../lib/format';
import { itemStatusBadge, keyStatusText } from './CatalogStatus';
import { Drafts, CreateTest } from './Drafts';
import { ImportZip } from './ImportZip';

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | null;
  options: FilterOption[];
  onChange: (value: string | null) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-semibold">
      {label}
      <select
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value === '' ? null : event.target.value)}
        className="min-h-11 rounded-lg border border-border bg-surface px-3 text-sm font-normal text-fg"
      >
        <option value="">Vše</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function TestCard({ item }: { item: ValidCatalogItem }) {
  const { test } = item;
  const total = countQuestions(test);
  return (
    <li>
      <Link
        to={`/katalog/${item.id}`}
        className="block rounded-panel border border-border bg-surface p-4 hover:bg-surface-muted"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="text-base font-bold tracking-tight">{test.title}</h3>
          {itemStatusBadge(item)}
        </div>
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm text-muted sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="inline font-semibold">Období: </dt>
            <dd className="inline">
              {test.metadata.dateLabel ?? test.metadata.date ?? UNSPECIFIED}
            </dd>
          </div>
          <div>
            <dt className="inline font-semibold">Varianta: </dt>
            <dd className="inline">{test.metadata.variant ?? UNSPECIFIED}</dd>
          </div>
          <div>
            <dt className="inline font-semibold">Oddíly: </dt>
            <dd className="inline">
              {test.sections.length} ({pluralQuestions(total)})
            </dd>
          </div>
          <div>
            <dt className="sr-only">Klíč odpovědí</dt>
            <dd>{keyStatusText(item)}</dd>
          </div>
        </dl>
      </Link>
    </li>
  );
}

function InvalidList({ items }: { items: CatalogItem[] }) {
  if (items.length === 0) return null;
  return (
    <Panel title="Nedostupné testy" headingLevel={2}>
      <p className="mb-3 text-sm text-muted">
        Tyto definice neprošly validací. Ostatní testy fungují normálně.
      </p>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.id} className="rounded-lg border border-danger p-3">
            <p className="flex items-center gap-2 font-semibold">
              <Link to={`/katalog/${item.id}`} className="font-mono text-sm underline">
                {item.id}
              </Link>{' '}
              <Badge tone="danger">Nedostupný</Badge>
            </p>
            <ul className="mt-2 list-disc pl-5 text-sm text-muted">
              {item.diagnostics.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function CatalogPage() {
  usePageTitle('Katalog');
  const { state, reload } = useCatalog();
  const [filters, setFilters] = useState<CatalogFilters>(NO_FILTERS);

  const items = state.status === 'ready' ? state.items : null;
  const options = useMemo(() => (items ? collectFilterOptions(items) : null), [items]);
  const view = useMemo(() => (items ? filterAndSort(items, filters) : null), [items, filters]);

  return (
    <PageContainer title="Katalog testů">
      <div className="flex flex-wrap items-center gap-2">
        <CreateTest />
        <ImportZip />
      </div>

      <Drafts />

      {state.status === 'loading' && <LoadingState label="Načítám katalog…" />}

      {state.status === 'error' && (
        <ErrorState
          title="Katalog nelze načíst"
          description={
            <>
              {state.message}
              {state.details.length > 0 && (
                <span className="mt-2 block text-left">
                  {state.details.map((line, index) => (
                    <span key={index} className="block font-mono text-xs">
                      {line}
                    </span>
                  ))}
                </span>
              )}
            </>
          }
          onRetry={reload}
        />
      )}

      {items && items.length === 0 && (
        <Panel>
          <EmptyState
            title="Katalog je zatím prázdný"
            description="Přidejte první test tlačítkem Vytvořit test nebo Nahrát ZIP."
          />
        </Panel>
      )}

      {items && items.length > 0 && options && view && (
        <>
          <Panel title="Filtry" headingLevel={2}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
              <FilterSelect
                label="Období"
                value={filters.date}
                options={options.dates}
                onChange={(date) => setFilters({ ...filters, date })}
              />
              <FilterSelect
                label="Varianta"
                value={filters.variant}
                options={options.variants}
                onChange={(variant) => setFilters({ ...filters, variant })}
              />
              <FilterSelect
                label="Dostupný oddíl"
                value={filters.section}
                options={options.sections}
                onChange={(section) => setFilters({ ...filters, section })}
              />
              <Button onClick={() => setFilters(NO_FILTERS)}>Zrušit filtry</Button>
            </div>
          </Panel>

          <section aria-labelledby="seznam-testu">
            <h2 id="seznam-testu" className="mb-3 text-lg font-bold">
              Testy ({view.valid.length})
            </h2>
            {view.valid.length === 0 ? (
              <EmptyState
                title="Žádný test neodpovídá filtrům"
                description="Zkuste filtry zrušit."
                action={<Button onClick={() => setFilters(NO_FILTERS)}>Zrušit filtry</Button>}
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {view.valid.map((item) => (
                  <TestCard key={item.id} item={item} />
                ))}
              </ul>
            )}
          </section>

          <InvalidList items={view.invalid} />
        </>
      )}
    </PageContainer>
  );
}
