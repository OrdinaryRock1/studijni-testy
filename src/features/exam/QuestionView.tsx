import { useEffect, useState } from 'react';
import { Button } from '../../components/ui';
import { answerState, type AttemptQuestion, type QuestionResponse } from '../../domain/attempt';
import type { ImageRef } from '../../domain/catalogItem';
import type { OptionLabel } from '../../domain/testDefinition';
import { cn } from '../../lib/cn';
import { QuestionSheet } from './QuestionSheet';
import { QuestionImages, ZoomControls } from './ZoomableImage';

export interface QuestionViewProps {
  questions: readonly AttemptQuestion[];
  responses: ReadonlyMap<string, QuestionResponse>;
  images: (questionId: string) => readonly ImageRef[];
  /** Popis obrázku s číslem úlohy a testem. */
  imageAlt: (question: AttemptQuestion) => string;
  onAnswer: (questionId: string, groupId: string, label: OptionLabel | null) => void;
  onClear: (questionId: string) => void;
  onToggleMark: (questionId: string) => void;
  /** Odpovědi nejdou měnit (oddíl se právě uzavírá). */
  disabled?: boolean;
  /** Klíč, pod kterým si záložka pamatuje aktuální úlohu. */
  positionKey?: string;
  /** Hlásí zobrazenou otázku (měření času); `null` po zavření. */
  onShow?: (questionId: string | null) => void;
  /** Popis pod číslem úlohy, např. z jakého testu otázka je. */
  caption?: (question: AttemptQuestion) => string | null;
}

function readPosition(key: string | undefined, count: number): number {
  try {
    const value = Number(key && sessionStorage.getItem(key));
    return Number.isInteger(value) && value > 0 && value < count ? value : 0;
  } catch {
    return 0;
  }
}

/** Cíl klávesy je pole, kde má klávesa vlastní význam. */
function ownsKey(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('[data-zoom-frame="zoomed"]')) return key.startsWith('Arrow');
  if (target instanceof HTMLInputElement && ['radio', 'checkbox'].includes(target.type))
    return key.startsWith('Arrow');
  return target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
}

/**
 * Úloha, odpovědi, přechody a přehled. Neví nic o ukládání ani času. Klávesy: písmeno vybere nebo zruší možnost, šipky přecházejí, M označí k návratu.
 */
export function QuestionView({
  questions,
  responses,
  images,
  imageAlt,
  onAnswer,
  onClear,
  onToggleMark,
  disabled = false,
  positionKey,
  onShow,
  caption,
}: QuestionViewProps) {
  const [index, setIndex] = useState(() => readPosition(positionKey, questions.length));
  const [zoom, setZoom] = useState(1);
  const question = questions[index]!;
  const response = responses.get(question.questionId);
  const state = answerState(question, response);

  const goTo = (next: number) => {
    if (next < 0 || next >= questions.length) return;
    setIndex(next);
    window.scrollTo?.({ top: 0 });
    try {
      if (positionKey) sessionStorage.setItem(positionKey, String(next));
    } catch {
      // jen pohodlí: bez úložiště se po obnovení začne první úlohou
    }
  };
  const pick = (groupId: string, label: OptionLabel) =>
    onAnswer(question.questionId, groupId, response?.answers[groupId] === label ? null : label);

  useEffect(() => {
    onShow?.(question.questionId);
    return () => onShow?.(null);
  }, [question.questionId, onShow]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('dialog[open]') || ownsKey(event.target, event.key)) return;
      if (event.key === 'ArrowRight') goTo(index + 1);
      else if (event.key === 'ArrowLeft') goTo(index - 1);
      else {
        if (disabled || event.repeat) return;
        const key = event.key.toUpperCase();
        const group = question.groups.find((g) => (g.options as string[]).includes(key));
        if (group) pick(group.id, key as OptionLabel);
        else if (key === 'M') onToggleMark(question.questionId);
        else return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="mx-auto grid w-full max-w-7xl items-start gap-5 px-4 py-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <section
          aria-labelledby="cislo-ulohy"
          className="rounded-panel border border-border bg-surface p-3 sm:p-5"
        >
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2
              id="cislo-ulohy"
              className="mr-auto text-lg font-bold tracking-tight"
              aria-live="polite"
            >
              Úloha {question.number}
            </h2>
            <ZoomControls zoom={zoom} onZoom={setZoom} />
            <Button
              size="sm"
              aria-pressed={response?.markedForReview ?? false}
              disabled={disabled}
              onClick={() => onToggleMark(question.questionId)}
              className="px-2! whitespace-nowrap aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-on-primary"
            >
              ★ K návratu
            </Button>
          </div>
          {caption?.(question) && (
            <p className="mb-2 text-sm font-semibold text-muted">{caption(question)}</p>
          )}
          <QuestionImages
            key={question.questionId}
            images={images(question.questionId)}
            alt={imageAlt(question)}
            zoom={zoom}
            onZoom={setZoom}
          />
        </section>

        <div className="bottom-0 z-10 mt-3 [@media(min-height:600px)]:sticky rounded-t-panel border border-b-0 border-border bg-surface p-3 shadow-[0_-4px_16px_rgb(0_0_0/0.12)] sm:px-5">
          <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
            {question.groups.map((group, gi) => {
              const range = `${group.options[0]}–${group.options.at(-1)}`;
              const name = question.groups.length > 1 ? `${gi + 1}. výběr (${range})` : 'Odpověď';
              return (
                <div key={group.id} role="group" aria-label={name}>
                  {question.groups.length > 1 && (
                    <p aria-hidden="true" className="mb-1 text-xs font-semibold text-muted">
                      {name}
                    </p>
                  )}
                  <div className="flex gap-2">
                    {group.options.map((label) => {
                      const selected = response?.answers[group.id] === label;
                      return (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={selected}
                          aria-label={`Možnost ${label}`}
                          disabled={disabled}
                          onClick={() => pick(group.id, label)}
                          className={cn(
                            'size-12 cursor-pointer rounded-full border text-base font-bold disabled:cursor-not-allowed disabled:opacity-50',
                            selected
                              ? 'border-transparent bg-accent text-on-accent'
                              : 'border-muted bg-surface text-fg hover:bg-surface-muted',
                          )}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between gap-1">
            <Button
              className="px-3! whitespace-nowrap"
              disabled={index === 0}
              onClick={() => goTo(index - 1)}
            >
              ← Předchozí
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className={cn('px-2! whitespace-nowrap underline', state === 'empty' && 'invisible')}
              disabled={disabled}
              onClick={() => onClear(question.questionId)}
            >
              Zrušit odpověď
            </Button>
            <Button
              variant="primary"
              className="px-3! whitespace-nowrap"
              disabled={index === questions.length - 1}
              onClick={() => goTo(index + 1)}
            >
              Další →
            </Button>
          </div>
        </div>
      </div>

      <div className="order-first min-w-0 lg:order-none lg:contents">
        <QuestionSheet
          questions={questions}
          responses={responses}
          current={index}
          onSelect={goTo}
        />
      </div>
    </div>
  );
}
