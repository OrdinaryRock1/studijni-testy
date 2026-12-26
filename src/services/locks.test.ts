import { makeLocks } from '../test/fixtures';
import { holdLock, withFreeLock, withFreeLocks } from './locks';

const tick = (ms = 0) => new Promise((done) => setTimeout(done, ms));
const hold = async (locks: ReturnType<typeof makeLocks>, name: string) => {
  const release = holdLock(
    locks,
    name,
    () => {},
    () => {},
  );
  await tick();
  return release;
};

it('cizí zámek: po krátkém čekání vrátí false a nic neudělá', async () => {
  const locks = makeLocks();
  const release = await hold(locks, 'a');
  const job = vi.fn(async () => {});
  expect(await withFreeLock(locks, 'a', job)).toBe(false);
  expect(job).not.toHaveBeenCalled();
  release();
});

it('zámek uvolněný během krátkého čekání nevadí', async () => {
  const locks = makeLocks();
  const release = await hold(locks, 'a');
  setTimeout(release, 100);
  const job = vi.fn(async () => {});
  expect(await withFreeLock(locks, 'a', job)).toBe(true);
  expect(job).toHaveBeenCalledTimes(1);
});

it('dvě vlastní operace po sobě na sebe počkají, i když první trvá dlouho', async () => {
  const locks = makeLocks();
  const done: number[] = [];
  const first = withFreeLocks(locks, ['b', 'a'], async () => {
    await tick(800);
    done.push(1);
  });
  const second = withFreeLocks(locks, ['a', 'b'], async () => void done.push(2));
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(done).toEqual([1, 2]);
});

it('chyba z operace projde ven, i AbortError po čekání na zámek', async () => {
  const locks = makeLocks();
  const fail = async () => {
    throw new DOMException('transakce zrušená', 'AbortError');
  };
  await expect(withFreeLock(locks, 'a', fail)).rejects.toThrow('transakce zrušená');
  const release = await hold(locks, 'b');
  setTimeout(release, 100);
  await expect(withFreeLock(locks, 'b', fail)).rejects.toThrow('transakce zrušená');
  // Po chybě je zámek zase volný.
  expect(await withFreeLock(locks, 'a', async () => {})).toBe(true);
});
