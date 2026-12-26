import type { Repository } from '../data/db/repository';
import { backupFileName, createBackup, notBackedUp, serializeBackup } from '../domain/backup';
import { settleExpired } from '../domain/attempt';
import { isSubmitted } from '../domain/evaluation';

export interface BackupServices {
  repository: Repository;
  now: () => number;
  /** Stažení souboru v prohlížeči; testy ho nahradí. */
  download: (fileName: string, data: string | Uint8Array, type?: string) => void;
}

export function downloadFile(
  fileName: string,
  data: string | Uint8Array,
  type = 'application/json',
): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Stáhne zálohu a zapamatuje si, které dokončené pokusy v ní jsou. */
export async function exportBackup({ repository, now, download }: BackupServices) {
  const { invalid, ...data } = await repository.exportData();
  const at = now();
  const fileName = backupFileName(at);
  download(fileName, serializeBackup(createBackup(data, at)));
  await repository.saveBackupMarker({
    key: 'backup',
    schemaVersion: 1,
    exportedAt: at,
    attemptIds: data.attempts.filter(isSubmitted).map((a) => a.id),
  });
  return { fileName, invalid, attempts: data.attempts.length };
}

/** Počet dokončených pokusů, které v žádné záloze nejsou, a čas poslední zálohy. */
export async function backupStatus({ repository, now }: BackupServices) {
  const [{ attempts }, marker] = await Promise.all([
    repository.listAttempts(),
    repository.loadBackupMarker(),
  ]);
  return {
    pending: notBackedUp(
      attempts.map((a) => settleExpired(a, now())),
      marker?.attemptIds ?? [],
    ),
    exportedAt: marker?.exportedAt ?? null,
  };
}
