import { useCallback, useEffect, useId, useState } from 'react';
import { useServices } from '../../app/services-context';
import { Button, Dialog, Panel, SavingNotice } from '../../components/ui';
import { BACKUP_LIMITS, parseBackup, planMerge, type Backup } from '../../domain/backup';
import { testIdsOf } from '../../domain/attempt';
import { isSubmitted } from '../../domain/evaluation';
import type { ImportMode } from '../../data/db/repository';
import { useCatalog } from '../../hooks/useCatalog';
import { useWaitNotice } from '../../hooks/useDeletion';
import { useTheme } from '../../hooks/useTheme';
import { formatDateTime, pluralAttempts } from '../../lib/format';
import { backupStatus, exportBackup } from '../../services/backup';
import { withFreeLocks, attemptLockName } from '../../services/locks';

interface Chosen {
  fileName: string;
  backup: Backup;
  added: number;
  updated: number;
  kept: number;
  differs: number;
  /** Testy ze zálohy, které katalog nemá. */
  unknownTests: string[];
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Export a import zálohy. Soubor se nejdřív celý ověří a ukáže souhrn; zapisuje se až na pokyn. */
export function BackupPanel({ onChange }: { onChange?: () => void }) {
  const services = useServices();
  const { repository, locks } = services;
  const { state: catalog } = useCatalog();
  const { syncFromStore } = useTheme();
  const inputId = useId();
  const [last, setLast] = useState<number | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const { waiting, onWait } = useWaitNotice();

  const refresh = useCallback(
    () =>
      backupStatus(services).then(
        (s) => setLast(s.exportedAt),
        () => setLast(null),
      ),
    [services],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setErrors([]);
    setMessage(null);
    try {
      await job();
    } catch (e) {
      setErrors([text(e)]);
    }
    setBusy(false);
  };

  const saveBackup = async () => {
    const saved = await exportBackup(services);
    await refresh();
    return saved;
  };

  const onExport = () =>
    run(async () => {
      const { fileName, attempts, invalid } = await saveBackup();
      setMessage(
        `Záloha ${fileName} obsahuje ${pluralAttempts(attempts)}.` +
          (invalid ? ` Poškozené záznamy (${invalid}) v ní nejsou.` : ''),
      );
    });

  const onFile = (file: File | undefined) =>
    run(async () => {
      setChosen(null);
      if (!file) return;
      if (file.size > BACKUP_LIMITS.bytes) throw new Error('Soubor je větší než 20 MB.');
      const parsed = parseBackup(await file.text());
      if (!parsed.ok) {
        setErrors(parsed.errors);
        return;
      }
      const { attempts } = await repository.listAttempts();
      const plan = planMerge(attempts, parsed.backup.attempts);
      const known = new Set(catalog.status === 'ready' ? catalog.items.map((i) => i.id) : []);
      const unknownTests = [...new Set(parsed.backup.attempts.flatMap(testIdsOf))].filter(
        (id) => !known.has(id),
      );
      setChosen({
        fileName: file.name,
        backup: parsed.backup,
        added: plan.add.length,
        updated: plan.update.length,
        kept: plan.keep.length,
        differs: plan.differs.length,
        unknownTests,
      });
    });

  /** Zápis smí proběhnout, jen když žádný rozpracovaný pokus není otevřený v jiné záložce. */
  const apply = async (mode: ImportMode) => {
    const { attempts } = await repository.listAttempts();
    const names = attempts
      .filter((a) => a.status === 'in_progress')
      .map((a) => attemptLockName(a.id));
    const free = await withFreeLocks(
      locks,
      names,
      () => repository.importData(chosen!.backup, mode),
      onWait,
    );
    if (!free)
      throw new Error(
        'Rozpracovaný pokus je otevřený v jiné záložce. Zavřete ji a zkuste to znovu.',
      );
    // Obnovená data už v souboru jsou, takže je netřeba hned zálohovat znovu.
    const marker = await repository.loadBackupMarker();
    await repository.saveBackupMarker({
      key: 'backup',
      schemaVersion: 1,
      exportedAt: marker?.exportedAt ?? Date.parse(chosen!.backup.exportedAt),
      attemptIds: [
        ...new Set([
          ...(mode === 'merge' ? (marker?.attemptIds ?? []) : []),
          ...chosen!.backup.attempts.filter(isSubmitted).map((a) => a.id),
        ]),
      ],
    });
    await syncFromStore();
    setMessage(mode === 'merge' ? 'Záloha je sloučená.' : 'Data jsou nahrazená obsahem zálohy.');
    setChosen(null);
    await refresh();
    onChange?.();
  };

  const startReplace = () =>
    run(async () => {
      const { fileName, invalid } = await saveBackup();
      if (invalid)
        throw new Error(
          'V prohlížeči jsou poškozené záznamy, které záloha nemůže obsahovat. Nahrazení by je smazalo, proto ho nejde provést. Použijte sloučení.',
        );
      setReplacing(fileName);
    });

  return (
    <Panel title="Záloha dat">
      <p className="mb-3 text-sm text-muted">
        Soubor obsahuje pokusy, odpovědi, naměřené časy a nastavení. Testy ani správné odpovědi v
        něm nejsou; testy zálohujte exportem do ZIPu.
        {last !== null && ` Poslední záloha: ${formatDateTime(last)}.`}
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <Button variant="primary" disabled={busy} onClick={() => void onExport()}>
          Stáhnout zálohu
        </Button>
        <div>
          <label htmlFor={inputId} className="mb-1 block text-sm font-semibold">
            Obnovit ze zálohy
          </label>
          <input
            id={inputId}
            type="file"
            accept="application/json,.json"
            disabled={busy}
            className="max-w-full text-sm file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-lg file:border file:border-border file:bg-surface file:px-4 file:font-semibold file:text-fg"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void onFile(file);
            }}
          />
        </div>
      </div>

      <SavingNotice show={waiting} />
      {message && (
        <p role="status" className="mt-3 text-sm font-semibold">
          {message}
        </p>
      )}
      {errors.length > 0 && (
        <div role="alert" className="mt-3 text-sm font-semibold text-danger">
          <p>Nic se nezměnilo.</p>
          <ul className="list-disc pl-5">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {chosen && (
        <section aria-label="Obsah zálohy" className="mt-4 rounded-lg border border-border p-4">
          <h3 className="font-bold break-all">{chosen.fileName}</h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            <li>Vytvořena {formatDateTime(Date.parse(chosen.backup.exportedAt))}</li>
            <li>
              Pokusů: {chosen.backup.attempts.length} (dokončených{' '}
              {chosen.backup.attempts.filter(isSubmitted).length}, rozpracovaných{' '}
              {chosen.backup.attempts.filter((a) => a.status === 'in_progress').length})
            </li>
            <li>Odpovědí: {chosen.backup.responses.length}</li>
            <li>
              Sloučením přibude {chosen.added}, rozpracované nahradí dokončené: {chosen.updated}, už
              uložené zůstanou: {chosen.kept}
              {chosen.differs > 0 && ` (z toho ${chosen.differs} se liší a zůstane místní verze)`}
            </li>
            {chosen.unknownTests.length > 0 && (
              <li className="font-semibold">
                Testy, které katalog nemá: {chosen.unknownTests.join(', ')}. Pokusy se uloží, ale
                nepůjdou vyhodnotit.
              </li>
            )}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void run(() => apply('merge'))}
            >
              Sloučit
            </Button>
            <Button disabled={busy} onClick={() => void startReplace()}>
              Nahradit všechna data…
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setChosen(null)}>
              Zrušit
            </Button>
          </div>
        </section>
      )}

      <Dialog
        open={replacing !== null}
        onClose={() => setReplacing(null)}
        title="Nahradit všechna data?"
        actions={
          <>
            <Button onClick={() => setReplacing(null)}>Ponechat současná data</Button>
            <Button
              variant="danger"
              onClick={() => {
                setReplacing(null);
                void run(() => apply('replace'));
              }}
            >
              Nahradit
            </Button>
          </>
        }
      >
        <p>
          Současné pokusy, odpovědi a nastavení se smažou a nahradí obsahem souboru. Záloha
          současných dat se právě stáhla jako <strong className="break-all">{replacing}</strong>.
          Zkontrolujte, že ji máte.
        </p>
      </Dialog>
    </Panel>
  );
}
