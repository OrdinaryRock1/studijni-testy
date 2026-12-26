import { z } from 'zod';
import { nonEmptyString } from './ids';

/** Body se počítají v celých třetinách (1 bod = 3), takže součet nikdy nemá chybu zaokrouhlení. */
export const THIRDS_PER_POINT = 3;
const thirds = z.number().int('Body musí být celý počet třetin.');

/**
 * Bodování testu. Jen explicitní, doložená pravidla: chybí-li, výsledek se nepočítá.
 * Není součástí `contentVersion`, protože nemění obsah, ke kterému se váže klíč.
 */
export const scoringSchema = z.strictObject({
  /** Verze pravidel; ukládá se k výsledku. Při změně bodů se musí změnit. */
  version: nonEmptyString,
  unit: z.literal('third'),
  correct: thirds.positive(),
  wrong: thirds.nonpositive(),
  unanswered: thirds,
  source: nonEmptyString,
  /**
   * Otázka s více skupinami možností je jedna úloha: všechny skupiny správně = `correct`, všechny
   * vyplněné a aspoň jedna špatně = `wrong`, některá nevyplněná = `incomplete`.
   */
  multiGroup: z
    .strictObject({
      rule: z.literal('all-or-wrong'),
      incomplete: thirds,
      /** Odkud pravidlo je; ukazuje se v aplikaci. */
      note: nonEmptyString,
    })
    .nullish()
    .transform((value) => value ?? null),
});
export type Scoring = z.output<typeof scoringSchema>;
