import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { PageContainer } from '../../components/layout/PageContainer';
import { Button, Dialog, ErrorState, LoadingState, Panel } from '../../components/ui';
import { analyzeDraft, listNumbers, parseKeyText, type Draft } from '../../domain/draft';
import { useCatalog } from '../../hooks/useCatalog';
import { useDraft } from '../../hooks/useDraft';
import { usePageTitle } from '../../hooks/usePageTitle';
import { publishDraft } from '../../services/tests';
import { inputClass } from './fields';
import { QuestionList } from './QuestionList';
import { readImages } from './readImages';
import { SettingsForm } from './SettingsForm';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function BuilderPage() {
  usePageTitle('Vytvořit test');
  const { draftId = '' } = useParams();
  // Jiný koncept = nový stav stránky.
  return <Builder key={draftId} draftId={draftId} />;
}

function Builder({ draftId }: { draftId: string }) {
  const services = useServices();
  const { reload } = useCatalog();
  const navigate = useNavigate();
  const { status, draft, save, update, addImages, flush } = useDraft(draftId);
  const unsaved = save.status !== 'saved';
  const published = useRef(false);
  const blocker = useBlocker(() => !published.current && save.status === 'error');

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  if (status === 'missing')
    return (
      <PageContainer title="Vytvořit test">
        <ErrorState title="Rozepsaný test už neexistuje" />
        <Link to="/katalog" className="font-semibold text-accent-text underline">
          Zpět do katalogu
        </Link>
      </PageContainer>
    );
  if (status === 'failed')
    return (
      <PageContainer title="Vytvořit test">
        <ErrorState title="Rozepsaný test nejde načíst" />
      </PageContainer>
    );
  if (status !== 'ready' || !draft)
    return (
      <PageContainer title="Vytvořit test">
        <LoadingState label="Otevírám rozepsaný test… Pokud je otevřený v jiné záložce, zavřete ji." />
      </PageContainer>
    );

  const publish = async () => {
    if (!(await flush())) throw new Error('Rozepsaný test se nepodařilo uložit.');
    const id = await publishDraft(services, draft);
    published.current = true;
    await reload();
    await navigate(`/katalog/${id}`);
  };

  return (
    <PageContainer title="Vytvořit test">
      <div aria-live="polite" className="text-sm">
        {save.status === 'saved' && <p className="text-muted">Rozepsaný test je uložený.</p>}
        {save.status === 'saving' && <p className="text-muted">Ukládám…</p>}
        {save.status === 'error' && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-danger">
            <p className="font-semibold">Poslední změny nejsou uložené. {save.message}</p>
            <Button onClick={() => update((d) => d)}>Zkusit uložit znovu</Button>
          </div>
        )}
      </div>

      <Upload draft={draft} addImages={addImages} />
      <SettingsForm draft={draft} update={update} />
      <Checks draft={draft} update={update} publish={publish} />

      <Dialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Odejít bez uložení?"
        actions={
          <>
            <Button variant="primary" onClick={() => blocker.reset?.()}>
              Zůstat
            </Button>
            <Button onClick={() => blocker.proceed?.()}>Odejít</Button>
          </>
        }
      >
        <p>Poslední změny se nepodařilo uložit a po odchodu se ztratí.</p>
      </Dialog>
    </PageContainer>
  );
}

function Upload({
  draft,
  addImages,
}: {
  draft: Draft;
  addImages: ReturnType<typeof useDraft>['addImages'];
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  const add = async (chosen: File[]) => {
    setBusy(true);
    setProblems([]);
    try {
      const read = await readImages(chosen, draft.files);
      if (read.files.length) await addImages(read.files, read.images);
      setProblems(read.rejected);
    } catch (error) {
      setProblems([`Obrázky se nepřidaly. ${text(error)}`]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Obrázky" headingLevel={2}>
      <p className="mb-3 text-sm text-muted">
        Vyberte naráz všechny screenshoty. Číslo otázky se pozná z názvu (01.png, 1.jpg,
        otazka-01.png), společné zadání k více otázkám z názvu jako text_24-28.png. Možnosti musí
        být vidět přímo v obrázku.
      </p>
      <Button variant="primary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Přidávám…' : 'Nahrát obrázky'}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        aria-label="Obrázky otázek"
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          e.target.value = '';
          if (chosen.length) void add(chosen);
        }}
      />
      {problems.length > 0 && (
        <ul role="alert" className="mt-3 list-disc pl-5 text-sm font-semibold text-danger">
          {problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Upozornění, klíč z textu, náhled a uložení testu. */
function Checks({
  draft,
  update,
  publish,
}: {
  draft: Draft;
  update: (change: (draft: Draft) => Draft) => void;
  publish: () => Promise<void>;
}) {
  const analysis = useMemo(() => analyzeDraft(draft), [draft]);
  const [keyText, setKeyText] = useState('');
  const [keyResult, setKeyResult] = useState<{ errors: string[]; applied: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyKey = () => {
    const parsed = parseKeyText(keyText, analysis.questions);
    if (parsed.errors.length) return setKeyResult({ errors: parsed.errors, applied: 0 });
    const answers = Object.fromEntries(
      analysis.questions
        .filter((q) => parsed.answers[q.number])
        .map((q) => [q.file.id, parsed.answers[q.number]!]),
    );
    update((d) => ({ ...d, answers: { ...d.answers, ...answers } }));
    setKeyResult({ errors: [], applied: Object.keys(answers).length });
    setKeyText('');
  };

  const store = async () => {
    setBusy(true);
    setError(null);
    try {
      await publish();
    } catch (e) {
      setError(text(e));
      setBusy(false);
    }
  };

  return (
    <>
      <Panel title="Správné odpovědi z textu" headingLevel={2}>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Klíč jako text (např. „1A 2C 3B“, u dvojice „7AE“)
          <textarea
            className={`${inputClass} py-2`}
            rows={3}
            value={keyText}
            onChange={(e) => setKeyText(e.target.value)}
          />
        </label>
        <p className="mt-2 text-sm text-muted">
          Nejdřív zkontrolujte čísla otázek v náhledu. Odpovědi zůstávají u obrázků: po změně čísel
          vložte text znovu.
        </p>
        <Button className="mt-3" disabled={!keyText.trim()} onClick={applyKey}>
          Použít odpovědi
        </Button>
        <div aria-live="polite" className="mt-2 text-sm font-semibold">
          {keyResult && keyResult.errors.length === 0 && (
            <p>Doplněno odpovědí: {keyResult.applied}.</p>
          )}
          {keyResult && keyResult.errors.length > 0 && (
            <div role="alert" className="text-danger">
              <p>Text se nepoužil.</p>
              <ul className="list-disc pl-5">
                {keyResult.errors.slice(0, 10).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Panel>

      {analysis.missing.length > 0 && draft.files.length > 0 && (
        <p role="status" className="rounded-lg border border-danger p-3 text-sm font-semibold">
          Chybí obrázky otázek: {listNumbers(analysis.missing)}.
        </p>
      )}
      <QuestionList draft={draft} analysis={analysis} update={update} />

      <Panel title="Uložení testu" headingLevel={2}>
        {analysis.warnings.map((w) => (
          <p key={w} className="mb-2 text-sm font-semibold">
            Upozornění: {w}
          </p>
        ))}
        {analysis.problems.length > 0 ? (
          <div className="text-sm">
            <p className="font-semibold">Test zatím zůstává rozepsaný a nejde spustit:</p>
            <ul aria-label="Co chybí" className="list-disc pl-5">
              {analysis.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-muted">
            Zkontrolováno: {analysis.questions.length} otázek s kompletním klíčem. Uložený test už
            nejde upravovat.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={busy || analysis.problems.length > 0}
            onClick={() => void store()}
          >
            {busy ? 'Ukládám test…' : 'Uložit test'}
          </Button>
          <Link to="/katalog">
            <Button>Zpět do katalogu</Button>
          </Link>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm font-semibold text-danger">
            Test se neuložil, rozepsaný zůstal. {error}
          </p>
        )}
      </Panel>
    </>
  );
}
