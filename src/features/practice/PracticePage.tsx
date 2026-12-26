import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { PageContainer } from '../../components/layout/PageContainer';
import { Button, EmptyState, ErrorState, LoadingState, Panel } from '../../components/ui';
import { createSelectionAttempt } from '../../domain/attempt';
import { isValid } from '../../domain/catalogItem';
import {
  filterPool,
  mistakeQuestions,
  questionPool,
  sample,
  type PoolQuestion,
} from '../../domain/practice';
import { typeLabel } from '../../domain/questionTypes';
import { useCatalog } from '../../hooks/useCatalog';
import { useHistory } from '../../hooks/useHistory';
import { usePageTitle } from '../../hooks/usePageTitle';
import { pluralQuestions } from '../../lib/format';

type Mode = 'random_practice' | 'wrong_answers';

export function PracticePage() {
  usePageTitle('Procvičování');
  const { state: catalog, reload: reloadCatalog } = useCatalog();
  const { state: history, reload } = useHistory();
  const services = useServices();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async (mode: Mode, pool: PoolQuestion[], count: number) => {
    setBusy(true);
    setError(null);
    try {
      if (!services.locks)
        throw new Error('Procvičování vyžaduje Web Locks (HTTPS nebo localhost).');
      const attempt = await services.repository.createAttempt(
        createSelectionAttempt(sample(pool, count, Math.random), {
          id: crypto.randomUUID(),
          mode,
          title: mode === 'wrong_answers' ? 'Chybné otázky' : 'Náhodný výběr',
          now: services.now(),
        }),
      );
      await navigate(`/pokus/${attempt.id}`);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  let content;
  if (catalog.status === 'error')
    content = <ErrorState title="Testy se nepodařilo načíst" onRetry={reloadCatalog} />;
  else if (history.status === 'error')
    content = (
      <ErrorState
        title="Historii se nepodařilo načíst"
        description={history.message}
        onRetry={reload}
      />
    );
  else if (catalog.status === 'loading' || history.status === 'loading')
    content = <LoadingState label="Připravuji otázky…" />;
  else {
    const pool = questionPool(catalog.items.filter(isValid));
    content =
      pool.length === 0 ? (
        <EmptyState title="Žádný test není připravený k procvičování" />
      ) : (
        <>
          <Mistakes
            pool={pool}
            entries={history.entries}
            locked={history.locked}
            busy={busy}
            onStart={(q, n) => void start('wrong_answers', q, n)}
          />
          <RandomSelection
            pool={pool}
            busy={busy}
            onStart={(q, n) => void start('random_practice', q, n)}
          />
        </>
      );
  }

  return (
    <PageContainer title="Procvičování">
      <p className="text-sm text-muted">
        Bez časového limitu. Výsledky těchto režimů se nepočítají do trendu celých testů.
      </p>
      {error && (
        <p role="alert" className="font-semibold text-danger">
          {error}
        </p>
      )}
      {content}
    </PageContainer>
  );
}

/** Počet otázek; prázdné pole = všechny. */
function CountField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        Počet otázek
      </label>
      <input
        id={id}
        type="number"
        min={1}
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 w-28 rounded-lg border border-border bg-surface px-3 text-fg"
      />
    </div>
  );
}
const countOf = (value: string, max: number) => {
  if (value.trim() === '') return max;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : 0;
};

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
      <input
        type="checkbox"
        className="size-5 accent-[var(--accent)]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

function Mistakes({
  pool,
  entries,
  locked,
  busy,
  onStart,
}: {
  pool: PoolQuestion[];
  entries: Parameters<typeof mistakeQuestions>[1];
  locked: ReadonlyMap<string, string>;
  busy: boolean;
  onStart: (questions: PoolQuestion[], count: number) => void;
}) {
  const [unanswered, setUnanswered] = useState(false);
  const [count, setCount] = useState('');
  const questions = mistakeQuestions(pool, entries, unanswered);
  const n = countOf(count, questions.length);
  const waiting = [...new Set(pool.map((q) => q.source.testId))].filter((id) => locked.has(id));
  return (
    <Panel title="Chybné otázky">
      <p className="mb-2 text-sm text-muted">
        Otázky, u kterých je poslední známá odpověď špatně. Po správné odpovědi ze seznamu zmizí.
      </p>
      {waiting.length > 0 && (
        <p role="status" className="mb-2 text-sm font-semibold text-warning-fg">
          Běží pokus s otázkami z {waiting.length === 1 ? '1 testu' : `${waiting.length} testů`}.
          Jeho klíč se nenačítá, takže tu mohou chybět novější výsledky.
        </p>
      )}
      <Check label="Přidat i nezodpovězené" checked={unanswered} onChange={setUnanswered} />
      {questions.length === 0 ? (
        <EmptyState
          title="Žádné otázky k opakování"
          description="Objeví se po vyhodnocení pokusu, ve kterém něco nevyšlo."
        />
      ) : (
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <CountField value={count} onChange={setCount} />
          <Button
            variant="primary"
            disabled={busy || n === 0}
            onClick={() => onStart(questions, n)}
          >
            Procvičit chyby
          </Button>
          <p className="self-center text-sm text-muted">
            K dispozici {pluralQuestions(questions.length)}.
          </p>
        </div>
      )}
    </Panel>
  );
}

function toggle(set: ReadonlySet<string>, value: string, on: boolean): Set<string> {
  const next = new Set(set);
  if (on) next.add(value);
  else next.delete(value);
  return next;
}

function RandomSelection({
  pool,
  busy,
  onStart,
}: {
  pool: PoolQuestion[];
  busy: boolean;
  onStart: (questions: PoolQuestion[], count: number) => void;
}) {
  const [sections, setSections] = useState<ReadonlySet<string>>(new Set());
  const [types, setTypes] = useState<ReadonlySet<string>>(new Set());
  const [count, setCount] = useState('10');
  const sectionNames = new Map(pool.map((q) => [q.source.sectionId, q.source.sectionTitle]));
  const typeIds = [...new Set(pool.map((q) => q.type ?? ''))];
  const questions = filterPool(pool, sections, types);
  const n = countOf(count, questions.length);
  return (
    <Panel title="Náhodný výběr">
      <p className="mb-2 text-sm text-muted">Ze všech testů. Bez zaškrtnutí se vybírá ze všeho.</p>
      <fieldset className="mb-3">
        <legend className="text-sm font-bold">Oddíl</legend>
        <div className="flex flex-wrap gap-x-5">
          {[...sectionNames].map(([id, title]) => (
            <Check
              key={id}
              label={title}
              checked={sections.has(id)}
              onChange={(on) => setSections(toggle(sections, id, on))}
            />
          ))}
        </div>
      </fieldset>
      <fieldset className="mb-3">
        <legend className="text-sm font-bold">Typ úlohy</legend>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-x-5">
          {typeIds.map((id) => (
            <Check
              key={id}
              label={`${typeLabel(id || null)} (${filterPool(pool, sections, new Set([id])).length})`}
              checked={types.has(id)}
              onChange={(on) => setTypes(toggle(types, id, on))}
            />
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <CountField value={count} onChange={setCount} />
        <Button variant="primary" disabled={busy || n === 0} onClick={() => onStart(questions, n)}>
          Spustit výběr
        </Button>
        <p className="self-center text-sm text-muted">
          K dispozici {pluralQuestions(questions.length)}.
        </p>
      </div>
    </Panel>
  );
}
