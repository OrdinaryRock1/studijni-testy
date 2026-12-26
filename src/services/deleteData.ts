import type { Repository } from '../data/db/repository';
import { settleExpired } from '../domain/attempt';
import { attemptLockName, withFreeLocks, type LockApi, type OnWait } from './locks';

interface Services {
  repository: Repository;
  locks: LockApi | null;
  now: () => number;
}

const busy = 'Pokus je otevřený v jiné záložce. Zavřete ji a zkuste to znovu.';

/** Provede mazání, jen když žádný z pokusů není otevřený v jiné záložce. */
async function guarded(
  locks: LockApi | null,
  ids: string[],
  job: () => Promise<void>,
  onWait?: OnWait,
) {
  if (!(await withFreeLocks(locks, ids.map(attemptLockName), job, onWait))) throw new Error(busy);
}

export const deleteAttempt = ({ repository, locks }: Services, id: string, onWait?: OnWait) =>
  guarded(locks, [id], () => repository.deleteAttempt(id), onWait);

export async function clearHistory({ repository, locks, now }: Services, onWait?: OnWait) {
  const time = now();
  const { attempts } = await repository.listAttempts();
  await guarded(
    locks,
    attempts.filter((a) => settleExpired(a, time).status !== 'in_progress').map((a) => a.id),
    () => repository.clearHistory(time),
    onWait,
  );
}

export async function resetAll({ repository, locks }: Omit<Services, 'now'>, onWait?: OnWait) {
  const { attempts } = await repository.listAttempts();
  await guarded(
    locks,
    attempts.map((a) => a.id),
    () => repository.resetAll(),
    onWait,
  );
  // Pozice v rozpracovaných pokusech už k ničemu nejsou.
  // Weby na stejné doméně sdílejí úložiště, proto se mažou jen vlastní klíče.
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('studijni-testy:')) sessionStorage.removeItem(key);
  } catch {
    // bez úložiště není co mazat
  }
}
