import { useCallback, useEffect, useState } from 'react';
import { Link, useBlocker, useParams } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import {
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Panel,
  SavingNotice,
} from '../../components/ui';
import {
  activeSection,
  shownSeconds,
  sourceOf,
  summarize,
  waitingSection,
  type Attempt,
  type AttemptQuestion,
  type AttemptSection,
} from '../../domain/attempt';
import { questionImages, type CatalogItem, type ValidCatalogItem } from '../../domain/catalogItem';
import { useCatalog } from '../../hooks/useCatalog';
import { useWaitNotice } from '../../hooks/useDeletion';
import { useExamSession } from '../../hooks/useExamSession';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatClock, formatTimeLimit, pluralQuestions } from '../../lib/format';
import type { ExamSession, ExamSnapshot } from '../../services/examSession';
import { SAVING_TEXT } from '../../services/locks';
import { FinishedAttempt } from '../review/FinishedAttempt';
import { QuestionView } from './QuestionView';

const numbers = (questions: AttemptQuestion[]) => questions.map((q) => q.number).join(', ');

export function AttemptPage() {
  const { attemptId = '' } = useParams();
  return <OpenAttempt key={attemptId} attemptId={attemptId} />;
}

function OpenAttempt({ attemptId }: { attemptId: string }) {
  const { session, snapshot } = useExamSession(attemptId);
  return (
    <>
      <AttemptScreen session={session} snapshot={snapshot} />
      <LeaveGuard session={session} snapshot={snapshot} />
    </>
  );
}

/**
 * Odchod uvnitř aplikace (odkaz, tlačítko Zpět) `beforeunload` nevyvolá a neuložené odpovědi by se
 * zavřením relace ztratily. Probíhající zápis se dokončí a odchod pokračuje sám; po chybě se ptá.
 */
function LeaveGuard({ session, snapshot }: { session: ExamSession; snapshot: ExamSnapshot }) {
  const blocker = useBlocker(() => session.hasUnsaved());
  useEffect(() => {
    if (blocker.state === 'blocked' && snapshot.save === 'saved') blocker.proceed();
  }, [blocker, snapshot.save]);
  return (
    <Dialog
      open={blocker.state === 'blocked' && snapshot.save === 'error'}
      onClose={() => blocker.reset?.()}
      title="Odejít bez uložení?"
      actions={
        <>
          <Button onClick={() => blocker.proceed?.()}>Odejít bez uložení</Button>
          <Button variant="primary" onClick={() => blocker.reset?.()}>
            Zůstat
          </Button>
        </>
      }
    >
      Některé odpovědi se nepodařilo uložit. Když odejdete, ztratí se.
    </Dialog>
  );
}

function AttemptScreen({ session, snapshot }: { session: ExamSession; snapshot: ExamSnapshot }) {
  const { attempt, phase } = snapshot;
  usePageTitle(attempt?.testTitle ?? 'Pokus');

  // Jedna větev pro obojí: text se mění v témže prvku, takže ho čtečka obrazovky ohlásí.
  if (phase === 'loading' || phase === 'finishing')
    return (
      <PageContainer title="Pokus">
        <LoadingState label={phase === 'finishing' ? SAVING_TEXT : 'Načítám pokus…'} />
      </PageContainer>
    );
  if (phase === 'other-tab')
    return (
      <PageContainer title="Pokus je otevřený jinde">
        <EmptyState
          title="Tento pokus je otevřený v jiné záložce"
          description="Pokračovat jde jen v jedné záložce. Jakmile tu druhou zavřete, otevře se pokus tady sám. Čas mezitím běží dál."
        />
      </PageContainer>
    );
  if (phase === 'missing')
    return (
      <PageContainer title="Pokus nenalezen">
        <ErrorState title="Tento pokus v prohlížeči uložený není" />
        <BackLinks />
      </PageContainer>
    );
  if (phase === 'failed' || !attempt)
    return (
      <PageContainer title="Pokus nelze otevřít">
        <ErrorState
          title="Pokus se nepodařilo otevřít"
          description={snapshot.message}
          onRetry={() => session.reload()}
        />
        <BackLinks />
      </PageContainer>
    );
  if (attempt.status === 'abandoned')
    return (
      <PageContainer title={attempt.testTitle}>
        <EmptyState title="Pokus byl zahozen" description="Nelze v něm pokračovat." />
        <BackLinks />
      </PageContainer>
    );
  if (attempt.status !== 'in_progress')
    return (
      <>
        {/* Posun hodin mohl test sám ukončit; bez hlášení by nebylo jasné proč. */}
        <ClockAlert snapshot={snapshot} />
        <FinishedAttempt attempt={attempt} responses={snapshot.responses} />
      </>
    );
  return <Running session={session} snapshot={snapshot} attempt={attempt} />;
}

function BackLinks() {
  return (
    <p className="flex flex-wrap gap-4 text-sm font-semibold text-accent-text underline">
      <Link to="/katalog">Katalog testů</Link>
      <Link to="/vysledky">Dokončené pokusy</Link>
    </p>
  );
}

function Running({
  session,
  snapshot,
  attempt,
}: {
  session: ExamSession;
  snapshot: ExamSnapshot;
  attempt: Attempt;
}) {
  const { state, reload } = useCatalog();
  const { waiting, onWait } = useWaitNotice();
  // Zahození čeká ve stejné frontě jako zápisy před ním.
  useEffect(() => {
    onWait(snapshot.busy);
    return () => onWait(false);
  }, [snapshot.busy, onWait]);
  if (state.status === 'loading')
    return (
      <PageContainer title={attempt.testTitle}>
        <LoadingState label="Načítám test…" />
      </PageContainer>
    );
  if (state.status === 'error')
    return (
      <PageContainer title={attempt.testTitle}>
        <ErrorState
          title="Test se nepodařilo načíst"
          description="Uložené odpovědi zůstaly zachované."
          onRetry={reload}
        />
      </PageContainer>
    );
  const items = new Map(state.items.map((i) => [i.id, i]));
  const usable = attempt.sections.every((s) =>
    s.questions.every((q) => {
      const from = sourceOf(attempt, s, q);
      const item = items.get(from.testId);
      return item?.status === 'ready' && item.test.contentVersion === from.testContentVersion;
    }),
  );
  if (!usable)
    return (
      <PageContainer title={attempt.testTitle}>
        <ErrorState
          title="V pokusu nejde pokračovat"
          description="Test byl od zahájení pokusu změněn nebo není dostupný. Uložené odpovědi zůstaly zachované."
        />
        <SaveAlert session={session} snapshot={snapshot} />
        <SavingNotice show={waiting} />
        <div>
          <Button onClick={() => void session.abandon()} busy={snapshot.busy}>
            Zahodit pokus
          </Button>
        </div>
        <BackLinks />
      </PageContainer>
    );
  const section = activeSection(attempt);
  if (!section) return <Pause session={session} snapshot={snapshot} attempt={attempt} />;
  return (
    <Exam
      key={section.sectionId}
      session={session}
      snapshot={snapshot}
      attempt={attempt}
      section={section}
      items={items}
    />
  );
}

function SaveAlert({ session, snapshot }: { session: ExamSession; snapshot: ExamSnapshot }) {
  if (snapshot.save !== 'error') return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 bg-danger px-4 py-2 text-sm font-semibold text-on-danger sm:px-6"
    >
      <span>
        {session.hasUnsaved() ? 'Odpovědi nejsou uložené. Nezavírejte stránku. ' : ''}
        {snapshot.saveError}
      </span>
      {session.hasUnsaved() && (
        <Button size="sm" onClick={() => session.retry()}>
          Uložit znovu
        </Button>
      )}
    </div>
  );
}

function ClockAlert({ snapshot }: { snapshot: ExamSnapshot }) {
  if (!snapshot.clockShifted) return null;
  return (
    <p
      role="alert"
      className="bg-warning-bg px-4 py-2 text-sm font-semibold text-warning-fg sm:px-6"
    >
      Systémové hodiny se během pokusu posunuly. Posun dopředu se počítá jako uplynulý čas, stejně
      jako uspání počítače. Posun zpět čas nepřidá, dokud je stránka otevřená. Zkontrolujte čas v
      počítači.
    </p>
  );
}

function Pause({
  session,
  snapshot,
  attempt,
}: {
  session: ExamSession;
  snapshot: ExamSnapshot;
  attempt: Attempt;
}) {
  const next = waitingSection(attempt)!;
  const previous = attempt.sections.filter((s) => s.status === 'closed').at(-1);
  return (
    <>
      <SaveAlert session={session} snapshot={snapshot} />
      <ClockAlert snapshot={snapshot} />
      <PageContainer title={attempt.testTitle}>
        <Panel title={`Připraveno: ${next.title}`}>
          {previous && (
            <p className="mb-2">
              {previous.title}: {previous.closedBy === 'timeout' ? 'čas vypršel.' : 'ukončen.'}{' '}
              Vrátit se do něj nelze.
            </p>
          )}
          <p className="mb-4 text-muted">
            {pluralQuestions(next.questions.length)} · {formatTimeLimit(next.timeLimitSeconds)}. Čas
            začne běžet až po spuštění. Pauza není omezená a stránku můžete zavřít.
          </p>
          <Button
            variant="primary"
            disabled={snapshot.busy}
            onClick={() => void session.startNextSection()}
          >
            Spustit: {next.title}
          </Button>
        </Panel>
      </PageContainer>
    </>
  );
}

function Exam({
  session,
  snapshot,
  attempt,
  section,
  items,
}: {
  session: ExamSession;
  snapshot: ExamSnapshot;
  attempt: Attempt;
  section: AttemptSection;
  items: ReadonlyMap<string, CatalogItem>;
}) {
  const [confirming, setConfirming] = useState(false);
  const seconds = shownSeconds(section, snapshot.now);
  const last = attempt.sections.at(-1) === section;
  const summary = summarize(section.questions, snapshot.responses);
  const finish = last ? 'Odevzdat' : 'Ukončit oddíl';
  const images = useCallback(
    (questionId: string) => {
      const question = section.questions.find((q) => q.questionId === questionId)!;
      const from = sourceOf(attempt, section, question);
      const item = items.get(from.testId) as ValidCatalogItem;
      return questionImages(item, from.questionId);
    },
    [attempt, section, items],
  );
  const onShow = useCallback((questionId: string | null) => session.show(questionId), [session]);
  const imageAlt = useCallback(
    (question: AttemptQuestion) => {
      const from = sourceOf(attempt, section, question);
      return `Zadání úlohy ${from.number}, ${from.testTitle}`;
    },
    [attempt, section],
  );
  const caption = (q: AttemptQuestion) =>
    q.source ? `${q.source.testTitle} · úloha ${q.source.number}` : null;
  return (
    <>
      <div className="sticky top-0 z-20">
        <section aria-labelledby="stav-oddilu" className="bg-accent text-on-accent">
          <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-2 sm:px-6 sm:py-3">
            <div>
              <h1 id="stav-oddilu" className="text-sm font-bold sm:text-lg">
                {section.title}
              </h1>
              {seconds === null ? (
                <p className="text-xl font-bold sm:text-3xl">Bez limitu</p>
              ) : (
                <p
                  role="timer"
                  aria-label="Zbývající čas"
                  className="text-3xl leading-none font-bold tracking-tight tabular-nums sm:text-6xl"
                >
                  {formatClock(seconds)}
                </p>
              )}
              <p className="sr-only" aria-live="polite">
                {seconds !== null && seconds <= 60
                  ? 'Zbývá poslední minuta.'
                  : seconds !== null && seconds <= 300
                    ? 'Zbývá posledních pět minut.'
                    : ''}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <Button
                variant="onAccent"
                disabled={snapshot.busy}
                onClick={() => setConfirming(true)}
              >
                {finish}
              </Button>
              <p className="text-xs font-semibold" data-save={snapshot.save} aria-live="polite">
                {snapshot.save === 'saved'
                  ? 'Uloženo'
                  : snapshot.save === 'saving'
                    ? 'Ukládám…'
                    : 'Neuloženo'}
              </p>
            </div>
          </div>
          {seconds !== null && (
            <div
              aria-hidden="true"
              className="mx-auto flex w-full max-w-7xl gap-1 px-4 pb-2 sm:px-6"
            >
              {attempt.sections.map((s) => {
                const limit = s.timeLimitSeconds ?? 1;
                const left = s === section ? seconds / limit : s.status === 'closed' ? 0 : 1;
                return (
                  <div
                    key={s.sectionId}
                    className="h-1.5 overflow-hidden rounded-full bg-on-accent/20"
                    style={{ flexGrow: limit, flexBasis: 0 }}
                  >
                    <div
                      className="h-full rounded-full bg-on-accent"
                      style={{ width: `${(1 - left) * 100}%` }}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>
        <SaveAlert session={session} snapshot={snapshot} />
        <ClockAlert snapshot={snapshot} />
      </div>

      <QuestionView
        questions={section.questions}
        responses={snapshot.responses}
        images={images}
        imageAlt={imageAlt}
        onShow={onShow}
        caption={caption}
        onAnswer={(q, g, label) => session.answer(q, g, label)}
        onClear={(q) => session.clearAnswer(q)}
        onToggleMark={(q) => session.toggleMark(q)}
        disabled={snapshot.busy || seconds === 0}
        positionKey={`studijni-testy:position:${attempt.id}:${section.sectionId}`}
      />

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={last ? 'Odevzdat pokus?' : `Ukončit ${section.title}?`}
        actions={
          <>
            <Button onClick={() => setConfirming(false)}>Pokračovat v řešení</Button>
            <Button
              variant="primary"
              disabled={snapshot.busy}
              onClick={() => {
                setConfirming(false);
                void session.closeSection();
              }}
            >
              {finish}
            </Button>
          </>
        }
      >
        <p className="font-semibold text-fg">
          Zodpovězeno {summary.answered} z {summary.total}.
        </p>
        <ul className="mt-2 flex flex-col gap-1">
          {summary.empty.length > 0 && (
            <li>
              Nezodpovězené ({summary.empty.length}): {numbers(summary.empty)}
            </li>
          )}
          {summary.partial.length > 0 && (
            <li>
              Neúplné ({summary.partial.length}): {numbers(summary.partial)}
            </li>
          )}
          {summary.marked.length > 0 && (
            <li>
              Označené k návratu ({summary.marked.length}): {numbers(summary.marked)}
            </li>
          )}
        </ul>
        <p className="mt-3">
          {last
            ? 'Odevzdaný pokus už nejde změnit.'
            : 'Do oddílu se už nevrátíte a zbylý čas se do dalšího nepřevede.'}
        </p>
      </Dialog>
    </>
  );
}
