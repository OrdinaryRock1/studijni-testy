import { Button, Panel } from '../../components/ui';
import { emptySection, parseRanges, type Draft, type DraftSection } from '../../domain/draft';
import { OPTION_LABELS } from '../../domain/testDefinition';
import { Field, inputClass } from './fields';

type Update = (change: (draft: Draft) => Draft) => void;

const span = (from: number, count: number) =>
  `${OPTION_LABELS[from]}–${OPTION_LABELS[from + count - 1] ?? '?'}`;

function CountSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-semibold">
      {label}
      <select className={inputClass} value={value} onChange={(e) => onChange(+e.target.value)}>
        {[2, 3, 4, 5, 6, 7, 8].map((n) => (
          <option key={n} value={n}>
            {n} ({span(0, n)})
          </option>
        ))}
      </select>
    </label>
  );
}

export function SettingsForm({ draft, update }: { draft: Draft; update: Update }) {
  const patch = (value: Partial<Draft>) => update((d) => ({ ...d, ...value }));
  const section = (index: number, value: Partial<DraftSection>) =>
    update((d) => ({
      ...d,
      sections: d.sections.map((s, i) => (i === index ? { ...s, ...value } : s)),
    }));
  const scoring = (value: Partial<Draft['scoring']>) =>
    update((d) => ({ ...d, scoring: { ...d.scoring, ...value } }));
  const paired = (parseRanges(draft.pairs)?.length ?? 0) > 0;
  const [first, second] = draft.pairSizes;

  return (
    <Panel title="Nastavení testu" headingLevel={2}>
      <div className="flex flex-col gap-5">
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <Field
            label="Název testu"
            value={draft.title}
            maxLength={120}
            onChange={(e) => patch({ title: e.target.value })}
          />
          <CountSelect
            label="Počet možností"
            value={draft.optionCount}
            onChange={(optionCount) => patch({ optionCount })}
          />
        </div>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 font-bold">Oddíly</legend>
          {draft.sections.map((s, i) => (
            <div
              key={i}
              role="group"
              aria-label={`Oddíl ${i + 1}`}
              className="grid grid-cols-3 gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-end"
            >
              <Field
                label="Název oddílu"
                className="col-span-3 sm:col-span-1"
                value={s.title}
                maxLength={80}
                onChange={(e) => section(i, { title: e.target.value })}
              />
              <Field
                label="Od otázky"
                inputMode="numeric"
                value={s.from}
                onChange={(e) => section(i, { from: e.target.value })}
              />
              <Field
                label="Do otázky"
                inputMode="numeric"
                value={s.to}
                onChange={(e) => section(i, { to: e.target.value })}
              />
              <Field
                label="Čas (min)"
                inputMode="numeric"
                value={s.minutes}
                onChange={(e) => section(i, { minutes: e.target.value })}
              />
              {draft.sections.length > 1 && (
                <Button
                  className="col-span-3 sm:col-span-1"
                  onClick={() =>
                    update((d) => ({ ...d, sections: d.sections.filter((_, n) => n !== i) }))
                  }
                >
                  Odebrat oddíl
                </Button>
              )}
            </div>
          ))}
          <div>
            <Button
              onClick={() =>
                update((d) => ({
                  ...d,
                  sections: [
                    ...d.sections,
                    { ...emptySection(), title: `Oddíl ${d.sections.length + 1}` },
                  ],
                }))
              }
            >
              Přidat oddíl
            </Button>
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2 font-bold">Otázky se dvěma odpověďmi</legend>
          <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <Field
              label="Čísla otázek (nepovinné)"
              placeholder="např. 7-9, 12"
              value={draft.pairs}
              onChange={(e) => patch({ pairs: e.target.value })}
            />
            {paired && (
              <>
                <CountSelect
                  label="Možností v první skupině"
                  value={first}
                  onChange={(n) => patch({ pairSizes: [n, second] })}
                />
                <CountSelect
                  label="Možností v druhé skupině"
                  value={second}
                  onChange={(n) => patch({ pairSizes: [first, n] })}
                />
              </>
            )}
          </div>
          {paired && (
            <p className="mt-2 text-sm text-muted">
              Skupiny: {span(0, first)} a {span(first, second)}.
            </p>
          )}
        </fieldset>

        <fieldset>
          <legend className="mb-2 font-bold">Bodování</legend>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field
              label="Správná odpověď"
              value={draft.scoring.correct}
              onChange={(e) => scoring({ correct: e.target.value })}
            />
            <Field
              label="Špatná odpověď"
              value={draft.scoring.wrong}
              onChange={(e) => scoring({ wrong: e.target.value })}
            />
            <Field
              label="Nezodpovězená"
              value={draft.scoring.unanswered}
              onChange={(e) => scoring({ unanswered: e.target.value })}
            />
            {paired && (
              <Field
                label="Neúplná dvojice"
                value={draft.scoring.incomplete}
                onChange={(e) => scoring({ incomplete: e.target.value })}
              />
            )}
          </div>
          <p className="mt-2 text-sm text-muted">
            Celé body nebo třetiny, např. 1, 0, -1 nebo -1/3.
            {paired && ' Dvojice se hodnotí jako jedna otázka: správně jen s oběma odpověďmi.'}
          </p>
        </fieldset>
      </div>
    </Panel>
  );
}
