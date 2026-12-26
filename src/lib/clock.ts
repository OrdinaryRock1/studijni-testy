/**
 * Čas aplikace: systémové hodiny pojištěné monotónními, dokud je stránka otevřená.
 *
 * `now()` = větší z (minulá hodnota + uplynulý monotónní čas) a systémového času. Posun hodin zpět
 * tak nepřidá žádný čas. Uspání počítače se započítá, i když monotónní hodiny během spánku stojí.
 * Daň za to: posun hodin dopředu nejde od uspání odlišit, a počítá se jako uplynulý čas.
 * Po obnovení stránky se začíná znovu od systémového času (formát databáze se nemění).
 */
export interface Clock {
  now: () => number;
  /** Systémové hodiny se během otevřené stránky rozešly s monotónními. */
  shifted: () => boolean;
}

/** Menší rozdíl (běžná synchronizace času) se nehlásí. */
export const CLOCK_TOLERANCE_MS = 30_000;

export function createClock(
  wall: () => number = () => Date.now(),
  mono: () => number = () => performance.now(),
): Clock {
  const wallStart = wall();
  const monoStart = mono();
  let effective = wallStart;
  let last = monoStart;
  let shifted = false;
  const now = () => {
    const m = mono();
    const w = wall();
    effective = Math.max(effective + (m - last), w);
    last = m;
    if (Math.abs(w - wallStart - (m - monoStart)) > CLOCK_TOLERANCE_MS) shifted = true;
    return Math.round(effective);
  };
  return {
    now,
    shifted: () => {
      now();
      return shifted;
    },
  };
}
