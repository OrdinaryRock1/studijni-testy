import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../../app/services-context';
import { Button } from '../../components/ui';
import { BACKUP_REMINDER_AFTER } from '../../domain/backup';
import { pluralAttempts } from '../../lib/format';
import { backupStatus, exportBackup } from '../../services/backup';

/** Připomenutí zálohy, když od poslední přibylo dost dokončených pokusů. */
export function BackupReminder() {
  const services = useServices();
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(
    () =>
      backupStatus(services).then(
        (s) => setPending(s.pending),
        () => setPending(0),
      ),
    [services],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  if (pending < BACKUP_REMINDER_AFTER) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-warning-fg bg-warning-bg px-4 py-3 text-sm font-semibold text-warning-fg"
    >
      <span>
        Od poslední zálohy přibylo {pluralAttempts(pending)}. Data jsou jen v tomto prohlížeči.
        {error && ` Zálohu se nepodařilo vytvořit: ${error}`}
      </span>
      <Button
        size="sm"
        onClick={() => {
          setError(null);
          exportBackup(services)
            .then(refresh)
            .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
        }}
      >
        Stáhnout zálohu
      </Button>
    </div>
  );
}
