import { z } from 'zod';

/** Malá ASCII písmena a číslice oddělené jednou pomlčkou (např. `zk-2024-a`). */
export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const idSchema = z
  .string()
  .min(1, 'Identifikátor nesmí být prázdný.')
  .max(100, 'Identifikátor je příliš dlouhý (max. 100 znaků).')
  .regex(ID_PATTERN, 'Identifikátor smí obsahovat jen malá ASCII písmena, číslice a pomlčky.');

export const nonEmptyString = z.string().trim().min(1, 'Hodnota nesmí být prázdná.').max(500);

export const positiveInt = z.number().int('Musí být celé číslo.').positive('Musí být kladné.');

export const isoDateTime = z.iso.datetime({ offset: true });
