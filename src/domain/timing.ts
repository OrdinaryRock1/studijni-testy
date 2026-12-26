import { z } from 'zod';
import { idSchema } from './ids';

/** Doba, po kterou byla otázka zobrazená v aktivní záložce. Chybějící záznam = neměřeno. */
export const timingSchema = z.strictObject({
  attemptId: z.string().min(1).max(100),
  questionId: idSchema,
  ms: z.number().int().positive(),
});
export type QuestionTiming = z.output<typeof timingSchema>;
