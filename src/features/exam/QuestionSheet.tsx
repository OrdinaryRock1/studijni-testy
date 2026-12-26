import { useState } from 'react';
import { Button } from '../../components/ui';
import {
  answerState,
  type AnswerState,
  type AttemptQuestion,
  type QuestionResponse,
} from '../../domain/attempt';
import { cn } from '../../lib/cn';

const STATE_LABEL: Record<AnswerState, string> = {
  empty: 'bez odpovědi',
  partial: 'neúplná odpověď',
  answered: 'zodpovězená',
};
const STATE_STYLE: Record<AnswerState, string> = {
  empty: 'border-border bg-surface text-fg',
  partial: 'border-dashed border-warning-fg bg-warning-bg text-warning-fg',
  answered: 'border-transparent bg-accent text-on-accent',
};

/** Přehled úloh oddílu. Na mobilu je sbalený za tlačítkem. */
export function QuestionSheet({
  questions,
  responses,
  current,
  onSelect,
}: {
  questions: readonly AttemptQuestion[];
  responses: ReadonlyMap<string, QuestionResponse>;
  current: number;
  onSelect: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const done = questions.filter(
    (q) => answerState(q, responses.get(q.questionId)) === 'answered',
  ).length;
  const range = `${questions[0]!.number}–${questions.at(-1)!.number}`;
  return (
    <section
      aria-label="Záznamový arch"
      className="rounded-panel border border-border bg-surface p-4 lg:sticky lg:top-40 lg:max-h-[calc(100dvh-11rem)] lg:overflow-y-auto"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight">Záznamový arch</h2>
          <p className="text-xs text-muted">
            Úlohy {range} · zodpovězeno {done} z {questions.length}
          </p>
        </div>
        <Button
          size="sm"
          className="lg:hidden"
          aria-expanded={open}
          aria-controls="arch-uloh"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Skrýt' : 'Zobrazit'}
        </Button>
      </div>
      <div id="arch-uloh" className={cn('mt-3 lg:block', !open && 'hidden')}>
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-2">
          {questions.map((q, index) => {
            const r = responses.get(q.questionId);
            const state = answerState(q, r);
            const picked = q.groups.map((g) => r?.answers[g.id] ?? '–').join(' ');
            return (
              <li key={q.questionId}>
                <button
                  type="button"
                  aria-current={index === current ? 'step' : undefined}
                  // Název obsahuje i viditelný text tlačítka (číslo a vybraná písmena).
                  aria-label={`Úloha ${q.number}${state === 'empty' ? '' : ` ${picked}`}, ${STATE_LABEL[state]}${r?.markedForReview ? ', označená k návratu' : ''}`}
                  data-state={state}
                  onClick={() => {
                    onSelect(index);
                    setOpen(false);
                  }}
                  className={cn(
                    'relative flex h-12 w-full cursor-pointer flex-col items-center justify-center rounded-lg border text-sm leading-tight font-bold tabular-nums',
                    STATE_STYLE[state],
                    index === current && 'ring-2 ring-fg ring-offset-2 ring-offset-surface',
                  )}
                >
                  {q.number}{' '}
                  <span className="text-[0.6875rem] font-semibold">
                    {state === 'empty' ? '\u00a0' : picked}
                  </span>
                  {r?.markedForReview && (
                    <span
                      aria-hidden="true"
                      // Ozdobný znak přes CSS: text tlačítka má odpovídat jeho názvu.
                      className="absolute -top-1.5 -right-1 flex size-4 items-center justify-center rounded-full bg-primary text-[0.625rem] text-on-primary after:content-['★']"
                    />
                  )}
                </button>
              </li>
            );
          })}
        </ol>
        <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {(['answered', 'partial', 'empty'] as const).map((state) => (
            <li key={state} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn('size-3 rounded-sm border', STATE_STYLE[state])}
              />
              {STATE_LABEL[state]}
            </li>
          ))}
          <li>★ k návratu</li>
        </ul>
      </div>
    </section>
  );
}
