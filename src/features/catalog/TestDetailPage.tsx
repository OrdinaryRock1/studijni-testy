import { Link, useParams } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import { ErrorState, LoadingState, Panel } from '../../components/ui';
import { isValid, UNSPECIFIED, upcomingReason } from '../../domain/catalogItem';
import { multiGroupText, scoringText } from '../../domain/evaluation';
import { countQuestions } from '../../domain/testDefinition';
import { useAttempts } from '../../hooks/useAttempts';
import { useCatalog } from '../../hooks/useCatalog';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatTimeLimit, pluralQuestions } from '../../lib/format';
import { AttemptItems } from '../exam/AttemptItems';
import { StartButton } from '../exam/StartButton';
import { itemStatusBadge, keyStatusText } from './CatalogStatus';
import { TestManagement } from './TestManagement';

export function TestDetailPage() {
  const { testId = '' } = useParams();
  const { state, reload } = useCatalog();
  const { state: stored, reload: reloadAttempts } = useAttempts();
  const attempts =
    stored.status === 'ready'
      ? stored.attempts.filter((a) => a.testId === testId && a.status === 'in_progress')
      : [];
  const item = state.status === 'ready' ? state.items.find((i) => i.id === testId) : undefined;
  usePageTitle(item && isValid(item) ? item.test.title : 'Detail testu');

  const back = (
    <Link to="/katalog" className="text-sm font-semibold text-accent-text underline">
      ← Zpět na katalog
    </Link>
  );

  if (state.status === 'loading') {
    return (
      <PageContainer title="Detail testu">
        <LoadingState label="Načítám katalog…" />
      </PageContainer>
    );
  }
  if (state.status === 'error') {
    return (
      <PageContainer title="Detail testu">
        {back}
        <ErrorState title="Katalog nelze načíst" description={state.message} onRetry={reload} />
      </PageContainer>
    );
  }
  if (!item) {
    return (
      <PageContainer title="Test nenalezen">
        {back}
        <ErrorState title="Test s tímto identifikátorem v katalogu není" />
      </PageContainer>
    );
  }
  if (!isValid(item)) {
    return (
      <PageContainer title={`Nedostupný test: ${item.id}`}>
        {back}
        <Panel title="Diagnostika" headingLevel={2}>
          <p className="mb-2 text-sm text-muted">
            Definice testu neprošla validací, a proto není spustitelný.
          </p>
          <ul className="list-disc pl-5 text-sm">
            {item.diagnostics.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </Panel>
        <TestManagement testId={item.id} title={item.id} exportable={false} />
      </PageContainer>
    );
  }

  const { test } = item;
  const sections = [...test.sections].sort((a, b) => a.order - b.order);
  const startable = item.status === 'ready';
  const notStartableHint =
    upcomingReason(test) === 'unverified-metadata'
      ? 'Metadata testu nejsou ověřená, proto zatím nelze spustit.'
      : 'Test nemá otázky, a proto není spustitelný.';

  return (
    <PageContainer title={test.title}>
      {back}
      <div>{itemStatusBadge(item)}</div>

      <Panel title="Metadata" headingLevel={2}>
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="font-semibold">Období</dt>
          <dd>{test.metadata.dateLabel ?? test.metadata.date ?? UNSPECIFIED}</dd>
          <dt className="font-semibold">Varianta</dt>
          <dd>{test.metadata.variant ?? UNSPECIFIED}</dd>
          <dt className="font-semibold">Zdroj</dt>
          <dd>{test.metadata.source}</dd>
          <dt className="font-semibold">Metadata ověřena</dt>
          <dd>{test.metadata.verified ? 'Ano' : 'Ne (neověřená)'}</dd>
          <dt className="font-semibold">Počet otázek</dt>
          <dd>{countQuestions(test)}</dd>
          <dt className="font-semibold">Klíč odpovědí</dt>
          <dd>{keyStatusText(item)}</dd>
          <dt className="font-semibold">Bodování</dt>
          <dd>
            {test.scoring ? (
              <>
                Hrubé skóre: {scoringText(test.scoring)}.
                {test.scoring.multiGroup && (
                  <> Úloha s více výběry je jedna: {multiGroupText(test.scoring)}.</>
                )}
              </>
            ) : (
              'Není definováno'
            )}
          </dd>
        </dl>
      </Panel>

      <Panel title="Oddíly" headingLevel={2}>
        {sections.length === 0 ? (
          <p className="text-sm text-muted">Test zatím neobsahuje žádné oddíly.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {sections.map((section) => (
              <li
                key={section.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
              >
                <div>
                  <h3 className="font-bold">{section.title}</h3>
                  <p className="text-sm text-muted">
                    {pluralQuestions(section.questions.length)} ·{' '}
                    {formatTimeLimit(section.timeLimitSeconds)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StartButton
                    test={test}
                    mode="section"
                    section={section}
                    attempts={attempts}
                    label="Spustit oddíl"
                  />
                  <StartButton
                    test={test}
                    mode="untimed_practice"
                    section={section}
                    attempts={attempts}
                    label="Procvičovat bez limitu"
                  />
                </div>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <StartButton
            test={test}
            mode="full_test"
            attempts={attempts}
            label="Spustit celý test"
            variant="primary"
          />
          {!startable && <p className="text-sm text-muted">{notStartableHint}</p>}
        </div>
      </Panel>

      {attempts.length > 0 && (
        <Panel title="Rozpracované pokusy" headingLevel={2}>
          <AttemptItems attempts={attempts} onChange={reloadAttempts} />
        </Panel>
      )}
      <TestManagement testId={item.id} title={test.title} />
    </PageContainer>
  );
}
