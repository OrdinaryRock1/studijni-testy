/** Zámek „pokus je otevřený v jediné záložce“ nad Web Locks. */
export type LockApi = Pick<LockManager, 'request'>;

/** Jak dlouho se čeká na zámek, který drží někdo jiný, než se to ohlásí. */
const OTHER_HOLDER_WAIT_MS = 400;

/**
 * Zámky, které tahle záložka drží jen dočasně: po zavření pokusu nebo konceptu dopisuje, nebo pod
 * nimi právě maže či přepisuje. Na ty se čeká, dokud neskončí, protože cizí nejsou.
 */
const finishing = new WeakMap<LockApi, Map<string, Promise<unknown>>>();

function trackFinishing(locks: LockApi, name: string, done: Promise<unknown>) {
  const names = finishing.get(locks) ?? new Map<string, Promise<unknown>>();
  finishing.set(locks, names.set(name, done));
  const forget = () => {
    if (names.get(name) === done) names.delete(name);
  };
  void done.then(forget, forget);
}

/**
 * Požádá o zámek a drží ho do zavolání vrácené funkce. Žádost čeká ve frontě, takže se zámek
 * převezme sám, jakmile ho druhá záložka uvolní (zavřením, odchodem ze stránky nebo pádem).
 * Vrácené funkci jde předat rozpracované zápisy; zámek se pustí, až doběhnou.
 */
export function holdLock(
  locks: LockApi,
  name: string,
  onHeld: () => void,
  onError: (error: unknown) => void,
): (after?: Promise<unknown>) => void {
  const abort = new AbortController();
  let release: () => void = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  let released = false;
  let held = false;
  const request = locks
    .request(name, { signal: abort.signal }, async () => {
      if (released) return;
      held = true;
      onHeld();
      await until;
    })
    .catch((error: unknown) => {
      if (!released) onError(error);
    });
  return (after) => {
    released = true;
    if (!held) {
      release();
      abort.abort();
      return;
    }
    trackFinishing(
      locks,
      name,
      Promise.resolve(after)
        .then(release, release)
        .then(() => request),
    );
  };
}

/** Provede `job`, jen když zámek nedrží jiná záložka; jinak vrátí `false` a nic neudělá. */
export function withFreeLock(
  locks: LockApi,
  name: string,
  job: () => Promise<unknown>,
): Promise<boolean> {
  const own = finishing.get(locks)?.get(name);
  const result = (async () => {
    await own?.catch(() => {});
    const free = await locks.request(name, { ifAvailable: true }, async (lock) => {
      if (!lock) return false;
      await job();
      return true;
    });
    return free || waitForLock(locks, name, job);
  })();
  trackFinishing(locks, name, result);
  return result;
}

/** Obsazený zámek: chvíli počká, jestli ho zavíraná záložka neuvolní. */
async function waitForLock(
  locks: LockApi,
  name: string,
  job: () => Promise<unknown>,
): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), OTHER_HOLDER_WAIT_MS);
  let granted = false;
  try {
    await locks.request(name, { signal: abort.signal }, async () => {
      granted = true;
      clearTimeout(timer);
      await job();
    });
  } catch (error) {
    // Vypršené čekání znamená `false`; chyba z `job` (i `AbortError`) jde dál.
    if (granted || !abort.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
  return granted;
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
  // Stejné pořadí ve všech operacích, aby na sebe dvě nečekaly navzájem.
  const [first, ...rest] = [...new Set(names)].sort();
  let done = false;
  await withFreeLock(locks, first!, async () => {
    done = await withFreeLocks(locks, rest, job);
  });
  return done;
}
