import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { PageContainer } from '../../components/layout/PageContainer';
import { Button, ErrorState, LoadingState, Panel } from '../../components/ui';
import {
  isSelectionMode,
  sourceOf,
  summarize,
  type Attempt,
  type QuestionResponse,
} from '../../domain/attempt';
import { isValid, questionImages, type ValidCatalogItem } from '../../domain/catalogItem';
import { formatThirds, percentCorrect, type QuestionReview } from '../../domain/evaluation';
import { useAttempts } from '../../hooks/useAttempts';
import { useCatalog } from '../../hooks/useCatalog';
import { useEvaluation } from '../../hooks/useEvaluation';
import { formatDuration } from '../../lib/format';
import { BackupReminder } from '../backup/BackupReminder';
import { StartButton } from '../exam/StartButton';
import { QuestionReviewPanel } from './QuestionReviewPanel';
import { ScoreSummary } from './ScoreSummary';

interface Props {
  attempt: Attempt;
  responses: ReadonlyMap<string, QuestionResponse>;
}

/** Odevzdaný pokus: výsledek, rozbor a opakování. Pokus se tu jen čte. */
export function FinishedAttempt({ attempt, responses }: Props) {
  const { state, reload } = useCatalog();
  const catalog = useMemo(
    () => (state.status === 'ready' ? state.items.filter(isValid) : []),
    [state],
  );
  const item = catalog.find((i) => i.id === attempt.testId) ?? null;
  const selection = isSelectionMode(attempt.mode);
  return (
    <PageContainer title={attempt.testTitle}>
      <p className="font-semibold">
        {attempt.status === 'auto_submitted' ? 'Čas vypršel, pokus je odevzdaný' : 'Odevzdáno'}
      </p>
      <BackupReminder />
      {state.status === 'loading' ? (
        <LoadingState label="Načítám test…" />
      ) : state.status === 'error' ? (
        <ErrorState
          title="Test se nepodařilo načíst"
          description="Uložené odpovědi zůstaly zachované."
          onRetry={reload}
        />
      ) : (
        <>
          <Result attempt={attempt} responses={responses} item={item} catalog={catalog} />
          {!selection && item?.status === 'ready' && <Repeat item={item} />}
        </>
      )}
      <p className="flex flex-wrap gap-4 text-sm font-semibold text-accent-text underline">
        <Link to="/vysledky">Dokončené pokusy</Link>
        {selection ? (
          <Link to="/procvicovani">Další procvičování</Link>
        ) : (
          <Link to="/katalog">Katalog testů</Link>
        )}
      </p>
    </PageContainer>
  );
}

/** Naměřené časy pokusu; bez záznamu je otázka „neměřeno“. */
function useTimings(attemptId: string) {
  const { repository } = useServices();
  const [timings, setTimings] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    let cancelled = false;
    repository.loadAttempt(attemptId).then(
      (loaded) => {
        if (loaded && !cancelled) setTimings(loaded.timings);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [repository, attemptId]);
  return timings;
}

function Result({
  attempt,
  responses,
  item,
  catalog,
}: Props & { item: ValidCatalogItem | null; catalog: readonly ValidCatalogItem[] }) {
  const { evaluation: e, retry } = useEvaluation(attempt, responses, item, catalog);
  const timings = useTimings(attempt.id);
  const selection = isSelectionMode(attempt.mode);
  const questions = attempt.sections.flatMap((s) =>
    s.questions.map((q) => ({ section: s, question: q })),
  );
  const describe = (q: QuestionReview) => {
    const found = questions.find((x) => x.question.questionId === q.questionId)!;
    const from = sourceOf(attempt, found.section, found.question);
    const test = catalog.find((i) => i.id === from.testId);
    return {
      images: test ? questionImages(test, from.questionId) : [],
      alt: `Zadání úlohy ${from.number}, ${from.testTitle}`,
      label: found.question.source ? `${from.testTitle} · úloha ${from.number}` : from.sectionTitle,
      time: formatDuration(timings.get(q.questionId) ?? null),
    };
  };
  if (!e) return <LoadingState label="Vyhodnocuji pokus…" />;
  if (e.status === 'removed')
    return (
      <Panel title="Test už v prohlížeči není">
        <p className="text-sm">
          Rozbor po úlohách potřebuje test a jeho klíč. Když test znovu nahrajete ze ZIPu, zobrazí
          se.
        </p>
        <p className="mt-3 text-sm font-semibold">
          Uložený výsledek: správně {e.stored.total.correct}, špatně {e.stored.total.wrong},
          nezodpovězeno {e.stored.total.unanswered}, neúplné {e.stored.total.incomplete} z{' '}
          {e.stored.total.total} úloh
          {!selection && `, hrubé skóre ${formatThirds(e.stored.total.thirds)}`}.
        </p>
      </Panel>
    );
  if (e.status === 'outdated')
    return (
      <>
        <Panel title="Starší verze obsahu testu">
          <p className="text-sm">
            Tento pokus vznikl ve starší verzi testu. Od té doby se některé otázky změnily; ty se z
            tohoto pokusu nezobrazují a nepočítají do chybných otázek ani statistik.
          </p>
          {e.reason && <p className="mt-2 text-sm text-muted">{e.reason}</p>}
          {e.stored ? (
            <p className="mt-3 text-sm font-semibold">
              Uložený výsledek: správně {e.stored.total.correct}, špatně {e.stored.total.wrong},
              nezodpovězeno {e.stored.total.unanswered}, neúplné {e.stored.total.incomplete} z{' '}
              {e.stored.total.total} úloh
              {!selection && `, hrubé skóre ${formatThirds(e.stored.total.thirds)}`}.
            </p>
          ) : (
            <p className="mt-3 text-sm font-semibold">Výsledek tohoto pokusu nebyl uložen.</p>
          )}
        </Panel>
        {e.evaluation && (
          <QuestionReviewPanel questions={e.evaluation.questions} describe={describe} />
        )}
      </>
    );
  if (e.status === 'ready' || e.status === 'selection')
    return (
      <>
        {e.saveError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-on-danger"
          >
            <span>Výsledek se nepodařilo uložit. {e.saveError}</span>
            <Button size="sm" onClick={retry}>
              Uložit znovu
            </Button>
          </div>
        )}
        {e.status === 'ready' ? (
          <ScoreSummary evaluation={e.evaluation} evaluatedAt={e.result?.evaluatedAt ?? null} />
        ) : (
          <Panel title="Výsledek">
            <p className="text-4xl font-bold tracking-tight tabular-nums">
              {percentCorrect(e.evaluation.total)}
            </p>
            <p className="mt-1 text-sm text-muted">
              Správně {e.evaluation.total.correct}, špatně {e.evaluation.total.wrong}, nezodpovězeno{' '}
              {e.evaluation.total.unanswered}, neúplné {e.evaluation.total.incomplete} z{' '}
              {e.evaluation.total.total} úloh. Procvičování se neboduje.
              {e.evaluation.skipped > 0 &&
                ` Nevyhodnoceno: ${e.evaluation.skipped} (test se změnil nebo nemá klíč).`}
            </p>
          </Panel>
        )}
        <QuestionReviewPanel questions={e.evaluation.questions} describe={describe} />
      </>
    );
  const s = summarize(
    attempt.sections.flatMap((x) => x.questions),
    responses,
  );
  return (
    <Panel title="Výsledek zatím nejde zobrazit">
      {e.status === 'not_available' && (
        <ul className="flex flex-col gap-1">
          {e.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {e.status === 'waiting' && (
        <p>
          Máte rozpracovaný jiný pokus téhož testu. Správné odpovědi se načtou, až ho odevzdáte nebo
          zahodíte.{' '}
          <Link to={`/pokus/${e.runningId}`} className="font-semibold text-accent-text underline">
            Otevřít rozpracovaný pokus
          </Link>
        </p>
      )}
      {e.status === 'failed' && (
        <ErrorState
          title="Klíč odpovědí se nepodařilo načíst"
          description={e.message}
          onRetry={retry}
        />
      )}
      <p className="mt-3 text-sm text-muted">
        Zodpovězeno {s.answered} z {s.total}. Odpovědi zůstávají uložené a pokus půjde vyhodnotit
        později.
      </p>
    </Panel>
  );
}

function Repeat({ item }: { item: ValidCatalogItem }) {
  const { state } = useAttempts();
  const attempts =
    state.status === 'ready'
      ? state.attempts.filter((a) => a.testId === item.id && a.status === 'in_progress')
      : [];
  return (
    <Panel title="Zkusit znovu">
      <p className="mb-3 text-sm text-muted">Založí nový pokus. Tento zůstane beze změny.</p>
      <div className="flex flex-wrap gap-2">
        <StartButton
          test={item.test}
          mode="full_test"
          attempts={attempts}
          label="Opakovat celý test"
          variant="primary"
        />
        {[...item.test.sections]
          .sort((a, b) => a.order - b.order)
          .map((section) => (
            <StartButton
              key={section.id}
              test={item.test}
              mode="section"
              section={section}
              attempts={attempts}
              label="Opakovat oddíl"
              showSection
            />
          ))}
      </div>
    </Panel>
  );
}
