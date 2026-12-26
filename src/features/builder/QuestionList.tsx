import { useServices } from '../../app/services-context';
import { Badge, Button, Panel } from '../../components/ui';
import {
  groupsFor,
  parseRanges,
  type Analysis,
  type Draft,
  type DraftFile,
  type FileRole,
} from '../../domain/draft';
import { useBlobUrl } from '../../hooks/useImageUrl';
import { cn } from '../../lib/cn';
import { inputClass, NumberField } from './fields';

type Update = (change: (draft: Draft) => Draft) => void;
interface Props {
  draft: Draft;
  analysis: Analysis;
  update: Update;
}

const changeFile = (update: Update, id: string, value: Partial<DraftFile>) =>
  update((d) => ({ ...d, files: d.files.map((f) => (f.id === id ? { ...f, ...value } : f)) }));

function Picture({ draftId, file }: { draftId: string; file: DraftFile }) {
  const { drafts } = useServices();
  const image = useBlobUrl(`${draftId}/${file.id}`, () => drafts.loadImage(draftId, file.id));
  if (image.failed)
    return <p className="text-sm font-semibold text-danger">Obrázek se nepodařilo načíst.</p>;
  if (!image.url) return <p className="text-sm text-muted">Načítám obrázek…</p>;
  return (
    <img
      src={image.url}
      alt={`Obrázek ze souboru ${file.name}`}
      className="max-h-[70vh] max-w-full rounded-lg border border-border bg-white"
    />
  );
}

/** Role a číslo (nebo rozsah) souboru a jeho odebrání. */
function Assignment({ file, update }: { file: DraftFile; update: Update }) {
  const set = (value: Partial<DraftFile>) => changeFile(update, file.id, value);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Druh
        <select
          className={inputClass}
          value={file.role}
          onChange={(e) => set({ role: e.target.value as FileRole })}
        >
          <option value="question">Otázka</option>
          <option value="shared">Společné zadání</option>
          <option value="unknown">Nepřiřazeno</option>
        </select>
      </label>
      {file.role === 'question' && (
        <NumberField label="Číslo" value={file.number} onCommit={(number) => set({ number })} />
      )}
      {file.role === 'shared' && (
        <>
          <NumberField label="Od" value={file.from} onCommit={(from) => set({ from })} />
          <NumberField label="Do" value={file.to} onCommit={(to) => set({ to })} />
        </>
      )}
      <Button
        onClick={() =>
          update((d) => {
            const answers = { ...d.answers };
            delete answers[file.id];
            return { ...d, answers, files: d.files.filter((f) => f.id !== file.id) };
          })
        }
      >
        Odebrat obrázek
      </Button>
    </div>
  );
}

function AnswerButtons({
  draft,
  file,
  update,
  number,
}: {
  draft: Draft;
  file: DraftFile;
  update: Update;
  number: number;
}) {
  const groups = groupsFor(draft, parseRanges(draft.pairs)?.includes(number) ?? false);
  const chosen = draft.answers[file.id] ?? [];
  return (
    <div className="flex flex-wrap items-center gap-4">
      <span className="text-sm font-semibold">Správná odpověď:</span>
      {groups.map((options, g) => (
        <div
          key={g}
          role="group"
          aria-label={`Správná odpověď otázky ${number}${groups.length > 1 ? `, skupina ${g + 1}` : ''}`}
          className="flex flex-wrap gap-1"
        >
          {options.map((letter) => (
            <button
              key={letter}
              type="button"
              aria-pressed={chosen[g] === letter}
              onClick={() =>
                update((d) => {
                  const next = groups.map((_, i) => d.answers[file.id]?.[i] ?? '');
                  next[g] = next[g] === letter ? '' : letter;
                  return { ...d, answers: { ...d.answers, [file.id]: next } };
                })
              }
              className={cn(
                'size-11 cursor-pointer rounded-lg border font-bold',
                chosen[g] === letter
                  ? 'border-transparent bg-primary text-on-primary'
                  : 'border-border bg-surface hover:bg-surface-muted',
              )}
            >
              {letter}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Vymění čísla dvou sousedních otázek; odpovědi zůstávají u svých obrázků. */
const swap = (update: Update, a: DraftFile, b: DraftFile) =>
  update((d) => ({
    ...d,
    files: d.files.map((f) =>
      f.id === a.id ? { ...f, number: b.number } : f.id === b.id ? { ...f, number: a.number } : f,
    ),
  }));

/** Náhled všech otázek s možností opravit přiřazení, pořadí a naklikat klíč. */
export function QuestionList({ draft, analysis, update }: Props) {
  const byName = (a: DraftFile, b: DraftFile) =>
    a.name.localeCompare(b.name, 'cs', { numeric: true });
  const questions = draft.files
    .filter((f) => f.role === 'question' && f.number !== null)
    .sort((a, b) => a.number! - b.number! || byName(a, b));
  const shared = draft.files
    .filter((f) => f.role === 'shared' && f.from !== null && f.to !== null)
    .sort((a, b) => a.from! - b.from! || byName(a, b));
  const placed = new Set([...questions, ...shared].map((f) => f.id));
  const unassigned = draft.files.filter((f) => !placed.has(f.id)).sort(byName);

  return (
    <>
      {unassigned.length > 0 && (
        <Panel title={`Nepřiřazené obrázky (${unassigned.length})`} headingLevel={2}>
          <p className="mb-3 text-sm text-muted">
            Z názvu nejde poznat, kam patří. Nastavte druh a číslo, nebo obrázek odeberte.
          </p>
          <ul className="flex flex-col gap-4">
            {unassigned.map((file) => (
              <li key={file.id} aria-label={file.name} className="flex flex-col gap-2">
                <p className="font-semibold">{file.name}</p>
                <Picture draftId={draft.id} file={file} />
                <Assignment file={file} update={update} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {shared.length > 0 && (
        <Panel title="Společná zadání" headingLevel={2}>
          <ul className="flex flex-col gap-4">
            {shared.map((file) => (
              <li key={file.id} aria-label={file.name} className="flex flex-col gap-2">
                <p className="font-semibold">
                  Otázky {file.from}–{file.to} <span className="text-muted">({file.name})</span>
                </p>
                <Picture draftId={draft.id} file={file} />
                <Assignment file={file} update={update} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {questions.length > 0 && (
        <Panel title={`Náhled otázek (${questions.length})`} headingLevel={2}>
          <ul className="flex flex-col gap-6">
            {questions.map((file, index) => {
              const number = file.number!;
              const texts = shared.filter((f) => f.from! <= number && number <= f.to!);
              const previous = questions[index - 1];
              const next = questions[index + 1];
              return (
                <li
                  key={file.id}
                  aria-label={`Otázka ${number} (${file.name})`}
                  className="flex flex-col gap-2 border-t border-border pt-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold">Otázka {number}</h3>
                    <span className="text-sm text-muted">{file.name}</span>
                    {analysis.duplicates.includes(number) && (
                      <Badge tone="danger">Duplicitní číslo</Badge>
                    )}
                    {texts.length > 0 && (
                      <Badge>Společné zadání: {texts.map((f) => f.name).join(', ')}</Badge>
                    )}
                  </div>
                  <Picture draftId={draft.id} file={file} />
                  <AnswerButtons draft={draft} file={file} update={update} number={number} />
                  <div className="flex flex-wrap items-end gap-2">
                    <Assignment file={file} update={update} />
                    <Button
                      aria-label={`Posunout otázku ${number} výš`}
                      disabled={!previous || previous.number === number}
                      onClick={() => swap(update, file, previous!)}
                    >
                      ↑
                    </Button>
                    <Button
                      aria-label={`Posunout otázku ${number} níž`}
                      disabled={!next || next.number === number}
                      onClick={() => swap(update, file, next!)}
                    >
                      ↓
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </>
  );
}
