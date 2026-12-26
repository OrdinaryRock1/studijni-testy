/** Zámek „pokus je otevřený v jediné záložce“ nad Web Locks. */
export type LockApi = Pick<LockManager, 'request'>;

/**
 * Požádá o zámek a drží ho do zavolání vrácené funkce. Žádost čeká ve frontě, takže se zámek
 * převezme sám, jakmile ho druhá záložka uvolní (zavřením, odchodem ze stránky nebo pádem).
 */
export function holdLock(
  locks: LockApi,
  name: string,
  onHeld: () => void,
  onError: (error: unknown) => void,
): () => void {
  const abort = new AbortController();
  let release: () => void = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  let released = false;
  locks
    .request(name, { signal: abort.signal }, async () => {
      if (released) return;
      onHeld();
      await until;
    })
    .catch((error: unknown) => {
      if (!released) onError(error);
    });
  return () => {
    released = true;
    release();
    abort.abort();
  };
}

/** Provede `job`, jen když zámek nikdo nedrží; jinak vrátí `false` a nic neudělá. */
export async function withFreeLock(
  locks: LockApi,
  name: string,
  job: () => Promise<unknown>,
): Promise<boolean> {
  return locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await job();
    return true;
  });
}

export const attemptLockName = (attemptId: string) => `studijni-testy:attempt:${attemptId}`;

export const draftLockName = (draftId: string) => `studijni-testy:draft:${draftId}`;

/** Jako `withFreeLock` pro víc pokusů najednou: buď jsou volné všechny, nebo se nic neprovede. */
export async function withFreeLocks(
  locks: LockApi | null,
  names: readonly string[],
  job: () => Promise<unknown>,
): Promise<boolean> {
  // Bez Web Locks žádná záložka pokus otevřený držet nemůže.
  if (!locks || names.length === 0) {
    await job();
    return true;
  }
  const [first, ...rest] = names;
  let done = false;
  await withFreeLock(locks, first!, async () => {
    done = await withFreeLocks(locks, rest, job);
  });
  return done;
}
