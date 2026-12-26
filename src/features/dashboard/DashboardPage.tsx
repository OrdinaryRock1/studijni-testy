import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import { EmptyState, ErrorState, LoadingState, Panel } from '../../components/ui';
import { formatThirds } from '../../domain/evaluation';
import { typeLabel } from '../../domain/questionTypes';
import {
  groupStats,
  MIN_ANSWERS,
  statisticsFacts,
  trend,
  weakest,
  type GroupStats,
  type TrendPoint,
} from '../../domain/statistics';
import { useCatalog } from '../../hooks/useCatalog';
import { useHistory } from '../../hooks/useHistory';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatDateTime, formatDuration, formatPercent, pluralAttempts } from '../../lib/format';
import { BackupReminder } from '../backup/BackupReminder';
import type { ChartPoint } from './TrendChart';

const TrendChart = lazy(() => import('./TrendChart'));
const day = new Intl.DateTimeFormat('cs', { day: 'numeric', month: 'numeric' });
const decimal = new Intl.NumberFormat('cs', { maximumFractionDigits: 2 });

export function DashboardPage() {
  usePageTitle('Dashboard');
  return (
    <PageContainer title="Dashboard">
      <BackupReminder />
      <Overview />
    </PageContainer>
  );
}

function Stat({ title, value, hint }: { title: string; value: string | null; hint: string }) {
  return (
    <Panel headingLevel={2} title={title}>
      {/* Chybějící data se nezobrazují jako nula. */}
      <p className="text-2xl font-bold tabular-nums">{value ?? 'Nedostatek dat'}</p>
      <p className="mt-1 text-sm text-muted">{hint}</p>
    </Panel>
  );
}

function Overview() {
  const { state: catalog } = useCatalog();
  const { state, reload } = useHistory();
  const [firstOnly, setFirstOnly] = useState(false);

  if (state.status === 'loading') return <LoadingState label="Počítám přehled…" />;
  if (state.status === 'error')
    return (
      <ErrorState
        title="Přehled se nepodařilo načíst"
        description={state.message}
        onRetry={reload}
      />
    );

  const { entries, attempts, locked } = state;
  const tests =
    catalog.status === 'ready' ? catalog.items.filter((i) => i.status === 'ready').length : 0;
  const points = trend(entries, attempts, firstOnly);
  const percents = points.flatMap((p) => (p.percent === null ? [] : [p.percent]));
  const facts = statisticsFacts(entries, attempts, firstOnly);
  const sections = groupStats(
    facts,
    (q) => q.sectionId,
    (q) => q.sectionTitle,
  );
  const types = groupStats(
    facts,
    (q) => q.type,
    (q) => typeLabel(q.type),
  ).sort(
    (a, b) => Number(a.id === null) - Number(b.id === null) || a.title.localeCompare(b.title, 'cs'),
  );
  const weak = weakest(types);

  return (
    <>
      {locked.size > 0 && (
        <p role="status" className="text-sm font-semibold text-warning-fg">
          Máte rozpracovaný pokus. Klíče jeho testů se teď nenačítají, takže přehled může u nich
          zaostávat.
        </p>
      )}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          className="size-5 accent-[var(--accent)]"
          checked={firstOnly}
          onChange={(e) => setFirstOnly(e.target.checked)}
        />
        Jen první pokusy (opakování výsledek zkresluje)
      </label>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          title="Dostupné testy"
          value={tests ? String(tests) : null}
          hint="Testy jsou na stránce Katalog."
        />
        <Stat
          title="Dokončené pokusy"
          value={entries.length ? String(entries.length) : null}
          hint="Všechny režimy."
        />
        <Stat
          title="Průměrná úspěšnost"
          value={
            percents.length
              ? formatPercent(percents.reduce((a, b) => a + b, 0) / percents.length)
              : null
          }
          hint={
            percents.length
              ? `Z celých testů s limitem (${pluralAttempts(percents.length)}).`
              : 'Jen z celých testů s limitem.'
          }
        />
      </div>

      <Trend points={points} />

      <Panel title="Nejslabší typy úloh">
        {weak.length === 0 ? (
          <EmptyState
            title="Zatím není dost dat"
            description={`Typ se hodnotí od ${MIN_ANSWERS} odpovědí.`}
          />
        ) : (
          <ol className="flex list-decimal flex-col gap-1 pl-5">
            {weak.map((t) => (
              <li key={t.id}>
                <span className="font-bold">{t.title}</span>: {formatPercent(t.percent)} správně z{' '}
                {t.questions} úloh
              </li>
            ))}
          </ol>
        )}
      </Panel>

      <Groups title="Výsledky po oddílech" column="Oddíl" rows={sections} />
      <Groups title="Výsledky podle typu úlohy" column="Typ" rows={types} markSmall />
      <p className="text-xs text-muted">
        Oddíly a typy se počítají ze všech dokončených pokusů kromě opakování chybných otázek.
        Úspěšnost je podíl správných ze všech vyhodnocených úloh. Čas je průměr jen z naměřených
        otázek.
      </p>
    </>
  );
}

function Trend({ points }: { points: TrendPoint[] }) {
  const data = (value: (p: TrendPoint) => number | null): ChartPoint[] =>
    points.map((p) => ({
      label: day.format(p.finishedAt),
      title: p.testTitle,
      repeated: p.repeated,
      value: value(p),
    }));
  return (
    <Panel title="Vývoj celých testů s limitem">
      {points.length === 0 ? (
        <EmptyState
          title="Zatím není dost dat"
          description="Trend vzniká z odevzdaných celých testů."
        />
      ) : (
        <>
          {/* Grafy jsou jen obrázek; totéž v textu je v seznamu pod nimi. */}
          <div className="grid gap-4 lg:grid-cols-2" aria-hidden="true">
            <figure>
              <figcaption className="mb-1 text-sm font-bold">Body</figcaption>
              <Suspense fallback={<LoadingState />}>
                <TrendChart
                  data={data((p) => p.points)}
                  format={(v) => `${decimal.format(v)} b.`}
                />
              </Suspense>
            </figure>
            <figure>
              <figcaption className="mb-1 text-sm font-bold">Správných odpovědí (%)</figcaption>
              <Suspense fallback={<LoadingState />}>
                <TrendChart
                  data={data((p) => p.percent)}
                  format={(v) => formatPercent(v)}
                  domain={[0, 100]}
                />
              </Suspense>
            </figure>
          </div>
          <p className="mt-2 text-xs text-muted">● první pokus · ○ opakovaný pokus</p>
          <ul
            aria-label="Vývoj výsledků v textu (totéž co grafy)"
            className="mt-3 flex flex-col divide-y divide-border text-sm"
          >
            {[...points].reverse().map((p) => (
              <li key={p.attemptId} className="flex flex-wrap justify-between gap-x-4 py-2">
                <Link
                  to={`/pokus/${p.attemptId}`}
                  className="font-semibold text-accent-text underline"
                >
                  {p.testTitle}
                </Link>
                <span className="text-muted">
                  {formatDateTime(p.finishedAt)}
                  {p.repeated && ' · opakovaný'}
                </span>
                <span className="font-bold tabular-nums">
                  {p.points === null ? 'body –' : `${formatThirds(Math.round(p.points * 3))} b.`} ·{' '}
                  {formatPercent(p.percent)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

function Groups({
  title,
  column,
  rows,
  markSmall = false,
}: {
  title: string;
  column: string;
  rows: GroupStats[];
  markSmall?: boolean;
}) {
  return (
    <Panel title={title}>
      {rows.length === 0 ? (
        <EmptyState title="Zatím není dost dat" />
      ) : (
        <table className="w-full text-xs sm:text-sm">
          <thead>
            <tr className="border-b border-border text-left align-bottom">
              <th scope="col" className="py-2 font-bold">
                {column}
              </th>
              <th scope="col" className="py-2 pl-2 text-right font-bold">
                Odpovědí
              </th>
              <th scope="col" className="py-2 pl-2 text-right font-bold">
                Správně
              </th>
              <th scope="col" className="py-2 pl-2 text-right font-bold">
                Čas/úlohu
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id ?? ''} className="border-b border-border last:border-0">
                <th scope="row" className="py-2 text-left font-semibold">
                  {r.title}
                  {markSmall && r.answered < MIN_ANSWERS && (
                    <span className="ml-2 inline-block rounded-full bg-warning-bg px-2 text-xs text-warning-fg">
                      málo dat
                    </span>
                  )}
                  <span
                    aria-hidden="true"
                    className="mt-1 block h-1.5 rounded-full bg-surface-muted"
                  >
                    {r.percent !== null && (
                      <span
                        className="block h-full rounded-full bg-accent-text"
                        style={{ width: `${r.percent}%` }}
                      />
                    )}
                  </span>
                </th>
                <td className="py-2 pl-2 text-right tabular-nums">{r.answered}</td>
                <td className="py-2 pl-2 text-right tabular-nums">{formatPercent(r.percent)}</td>
                <td className="py-2 pl-2 text-right tabular-nums">{formatDuration(r.averageMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
