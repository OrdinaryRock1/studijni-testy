import { useState } from 'react';
import { Button, EmptyState, Panel } from '../../components/ui';
import {
  matchesFilter,
  type GroupReview,
  type Outcome,
  type QuestionReview,
  type ReviewFilter,
} from '../../domain/evaluation';
import type { ImageRef } from '../../domain/catalogItem';
import { cn } from '../../lib/cn';
import { QuestionImages, ZoomControls } from '../exam/ZoomableImage';

/** Stav má vždy znak i slovo, barva je jen doplněk. */
const OUTCOME: Record<Outcome, { mark: string; label: string; style: string }> = {
  correct: { mark: '✓', label: 'správně', style: 'border-transparent bg-accent text-on-accent' },
  wrong: { mark: '✗', label: 'špatně', style: 'border-transparent bg-danger text-on-danger' },
  unanswered: {
    mark: '–',
    label: 'nezodpovězeno',
    style: 'border-border bg-surface text-fg',
  },
  incomplete: {
    mark: '…',
    label: 'neúplné',
    style: 'border-dashed border-warning-fg bg-warning-bg text-warning-fg',
  },
};
const FILTERS: Array<{ id: ReviewFilter; label: string }> = [
  { id: 'all', label: 'Všechny' },
  { id: 'wrong', label: 'Špatné' },
  { id: 'unanswered', label: 'Nezodpovězené a neúplné' },
  { id: 'marked', label: 'K návratu' },
];

/** Rozbor po úlohách. Nic neukládá a pokus nemění. */
export function QuestionReviewPanel({
  questions,
  describe,
}: {
  questions: QuestionReview[];
  /** Obrázky s popisem, oddíl nebo test a naměřený čas jedné úlohy. */
  describe: (question: QuestionReview) => {
    images: readonly ImageRef[];
    alt: string;
    label: string;
    time: string;
  };
}) {
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const shown = questions.filter((q) => matchesFilter(q, filter));
  const index = Math.max(
    0,
    shown.findIndex((q) => q.questionId === currentId),
  );
  const question = shown[index];
  const go = (step: number) => setCurrentId(shown[index + step]?.questionId ?? currentId);

  return (
    <Panel title="Rozbor úloh">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtr úloh">
        {FILTERS.map((f) => (
          <Button
            key={f.id}
            size="sm"
            variant={filter === f.id ? 'primary' : 'secondary'}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label} ({questions.filter((q) => matchesFilter(q, f.id)).length})
          </Button>
        ))}
      </div>
      {!question ? (
        <EmptyState title="Žádná úloha neodpovídá filtru" />
      ) : (
        <>
          <ol className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-2">
            {shown.map((q) => (
              <li key={q.questionId}>
                <button
                  type="button"
                  aria-current={q === question ? 'step' : undefined}
                  aria-label={`Úloha ${q.number}, ${OUTCOME[q.outcome].label}${q.marked ? ', označená k návratu' : ''}`}
                  data-outcome={q.outcome}
                  onClick={() => setCurrentId(q.questionId)}
                  className={cn(
                    'relative flex h-12 w-full cursor-pointer flex-col items-center justify-center rounded-lg border text-sm leading-tight font-bold tabular-nums',
                    OUTCOME[q.outcome].style,
                    q === question && 'ring-2 ring-fg ring-offset-2 ring-offset-surface',
                  )}
                >
                  {q.number}
                  <span aria-hidden="true">{OUTCOME[q.outcome].mark}</span>
                  {q.marked && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -right-1 flex size-4 items-center justify-center rounded-full bg-primary text-[0.625rem] text-on-primary"
                    >
                      ★
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-muted">
            ✓ správně · ✗ špatně · – nezodpovězeno · … neúplné · ★ k návratu
          </p>
          <Detail question={question} {...describe(question)} zoom={zoom} onZoom={setZoom} />
          <div className="mt-4 flex justify-between gap-2">
            <Button disabled={index === 0} onClick={() => go(-1)}>
              ← Předchozí
            </Button>
            <Button disabled={index === shown.length - 1} onClick={() => go(1)}>
              Další →
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}

function Detail({
  question,
  label,
  time,
  images,
  alt,
  zoom,
  onZoom,
}: {
  question: QuestionReview;
  label: string;
  time: string;
  images: readonly ImageRef[];
  alt: string;
  zoom: number;
  onZoom: (zoom: number) => void;
}) {
  const outcome = OUTCOME[question.outcome];
  return (
    <section aria-labelledby="rozbor-ulohy" className="mt-5 border-t border-border pt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="rozbor-ulohy" className="text-xl font-bold tracking-tight">
            Úloha {question.number}
          </h3>
          <p className="text-sm text-muted">
            {label} · čas: {time}
            {question.marked && ' · ★ označená k návratu'}
          </p>
        </div>
        <span
          className={cn('rounded-full border px-3 py-1 text-sm font-bold', outcome.style)}
          data-review-outcome={question.outcome}
        >
          <span aria-hidden="true">{outcome.mark}</span> {outcome.label}
        </span>
      </div>
      <div className="mb-2 flex justify-end">
        <ZoomControls zoom={zoom} onZoom={onZoom} />
      </div>
      <QuestionImages
        key={question.questionId}
        images={images}
        alt={alt}
        zoom={zoom}
        onZoom={onZoom}
      />
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {question.groups.map((g, i) => (
          <Answers
            key={g.groupId}
            group={g}
            title={
              question.groups.length > 1
                ? `${i + 1}. výběr (${g.options[0]}–${g.options.at(-1)})`
                : 'Odpověď'
            }
          />
        ))}
      </div>
    </section>
  );
}

function Answers({ group, title }: { group: GroupReview; title: string }) {
  const right = group.mine === group.correct;
  return (
    <div role="group" aria-label={title} className="rounded-lg border border-border p-3">
      <p className="mb-2 text-sm font-semibold text-muted">{title}</p>
      <dl className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2">
        <dt>Moje odpověď</dt>
        <dd className="text-right font-bold">
          {group.mine === null ? 'nevyplněno' : `${group.mine} ${right ? '✓ správně' : '✗ špatně'}`}
        </dd>
        <dt>Správná odpověď</dt>
        <dd className="text-right font-bold">{group.correct}</dd>
      </dl>
    </div>
  );
}
