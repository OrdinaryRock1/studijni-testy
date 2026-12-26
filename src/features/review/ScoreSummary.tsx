import { Panel } from '../../components/ui';
import {
  formatThirds,
  multiGroupText,
  percentCorrect,
  scoringText,
  type Evaluation,
  type Tally,
} from '../../domain/evaluation';

const ROWS: Array<{ label: string; value: (t: Tally) => string | number }> = [
  { label: 'Hrubé skóre', value: (t) => formatThirds(t.thirds) },
  { label: 'Podíl správných', value: percentCorrect },
  { label: 'Správné', value: (t) => t.correct },
  { label: 'Špatné', value: (t) => t.wrong },
  { label: 'Nezodpovězené', value: (t) => t.unanswered },
  { label: 'Neúplné', value: (t) => t.incomplete },
  { label: 'Úloh', value: (t) => t.total },
];
const date = new Intl.DateTimeFormat('cs', { dateStyle: 'medium', timeStyle: 'short' });

export function ScoreSummary({
  evaluation,
  evaluatedAt,
}: {
  evaluation: Evaluation;
  evaluatedAt: number | null;
}) {
  const { total, sections, scoring } = evaluation;
  const columns = [
    ...(sections.length > 1 ? [{ title: 'Celkem', tally: total }] : []),
    ...sections,
  ];
  const multi = evaluation.questions.filter((q) => q.groups.length > 1).map((q) => q.number);
  return (
    <Panel title="Výsledek">
      <p className="text-sm font-semibold text-muted">Hrubé skóre</p>
      <p className="mb-4 text-4xl font-bold tracking-tight tabular-nums" data-score>
        {formatThirds(total.thirds)}{' '}
        <span className="text-base font-semibold text-muted">
          z {formatThirds(total.total * scoring.correct)} bodů
        </span>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full max-w-2xl text-xs sm:text-sm">
          <thead>
            <tr className="border-b border-border align-bottom">
              <td />
              {columns.map((c) => (
                <th key={c.title} scope="col" className="py-2 pl-2 text-right font-bold sm:pl-3">
                  {c.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.label} className="border-b border-border last:border-0">
                <th scope="row" className="py-2 text-left font-semibold">
                  {row.label}
                </th>
                {columns.map((c) => (
                  <td key={c.title} className="py-2 pl-2 text-right tabular-nums sm:pl-3">
                    {row.value(c.tally)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-col gap-1 text-sm text-muted">
        <p>Bodování: {scoringText(scoring)}. Podíl správných je ze všech úloh pokusu.</p>
        {multi.length > 0 && (
          <p>
            Úlohy s více výběry ({multi.join(', ')}) se počítají jako jedna:{' '}
            {multiGroupText(scoring)}.
          </p>
        )}
        <p className="text-xs">
          Verze klíče {evaluation.keyVersion}, bodování {scoring.version}
          {evaluatedAt !== null && `, vyhodnoceno ${date.format(evaluatedAt)}`}.
        </p>
      </div>
    </Panel>
  );
}
