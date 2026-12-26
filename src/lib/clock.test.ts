import { createClock } from './clock';

function setup() {
  const t = { wall: 1_000_000, mono: 500 };
  const clock = createClock(
    () => t.wall,
    () => t.mono,
  );
  const pass = (ms: number) => {
    t.wall += ms;
    t.mono += ms;
  };
  return { t, clock, pass };
}

test('běžný chod odpovídá systémovým hodinám a nic nehlásí', () => {
  const { clock, pass } = setup();
  pass(5000);
  expect(clock.now()).toBe(1_005_000);
  expect(clock.shifted()).toBe(false);
});

test('posun hodin zpět nepřidá čas a ohlásí se', () => {
  const { t, clock, pass } = setup();
  pass(1000);
  clock.now();
  t.wall -= 3_600_000;
  pass(2000);
  expect(clock.now()).toBe(1_003_000);
  expect(clock.shifted()).toBe(true);
});

test('uspání s monotónními hodinami, které stojí, se započítá', () => {
  const { t, clock } = setup();
  t.wall += 600_000;
  expect(clock.now()).toBe(1_600_000);
  expect(clock.shifted()).toBe(true);
});

test('uspání, které monotónní hodiny počítají, se započítá bez hlášení', () => {
  const { clock, pass } = setup();
  pass(600_000);
  expect(clock.now()).toBe(1_600_000);
  expect(clock.shifted()).toBe(false);
});

test('po posunu dopředu a zpět se čas nevrací', () => {
  const { t, clock, pass } = setup();
  t.wall += 120_000;
  expect(clock.now()).toBe(1_120_000);
  t.wall -= 120_000;
  pass(1000);
  expect(clock.now()).toBe(1_121_000);
});
