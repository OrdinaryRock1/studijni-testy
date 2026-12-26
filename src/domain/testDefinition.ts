import { z } from 'zod';
import { checkRelativeContentPath } from './contentPath';
import { idSchema, nonEmptyString, positiveInt } from './ids';
import { parseVersioned, type ParseResult } from './parse';
import { scoringSchema } from './scoring';

export const TEST_SCHEMA_VERSION = 1;

/**
 * Označení možností odpovědi. Otázka může mít dvě samostatně vybírané skupiny, např. A–D a E–H
 * (`optionGroups`). Každá otázka proto v `test.json` uvádí vlastní seznam (`options`).
 */
export const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export const optionLabelSchema = z.enum(OPTION_LABELS);
export type OptionLabel = z.infer<typeof optionLabelSchema>;

const QUESTION_IMAGE = /^questions\/[a-z0-9][a-z0-9._-]*\.(png|jpg|jpeg|webp)$/i;

export const imagePathSchema = z.string().superRefine((value, ctx) => {
  const check = checkRelativeContentPath(value);
  if (!check.ok) {
    ctx.addIssue({ code: 'custom', message: check.reason });
    return;
  }
  if (!QUESTION_IMAGE.test(check.normalized)) {
    ctx.addIssue({
      code: 'custom',
      message: 'Obrázek musí být ve tvaru questions/<soubor>.png, .jpg nebo .webp.',
    });
  }
});

const dateSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/, 'Očekáváno YYYY-MM nebo YYYY-MM-DD.');

const optionalText = nonEmptyString.nullish().transform((value) => value ?? null);

const optionsSchema = z
  .array(optionLabelSchema)
  .min(2, 'Otázka musí mít alespoň dvě možnosti.')
  .refine((labels) => new Set(labels).size === labels.length, 'Možnosti se opakují.');

/** Samostatně vybíraná skupina možností (např. synonymum A–D a antonymum E–H u jedné úlohy). */
export const optionGroupSchema = z.strictObject({ id: idSchema, options: optionsSchema });
export type OptionGroup = z.infer<typeof optionGroupSchema>;

export const questionSchema = z
  .strictObject({
    id: idSchema,
    order: positiveInt,
    image: imagePathSchema,
    /** Společné zadání (text, tabulka) zobrazené nad otázkou; může ho sdílet víc otázek. */
    sharedImages: z.array(imagePathSchema).min(1).max(10).optional(),
    /** Všechny možnosti otázky; u otázky se skupinami je to jejich sjednocení v pořadí skupin. */
    options: optionsSchema,
    /** Jen u otázek s více samostatnými výběry; jinak chybí (= jedna skupina `options`). */
    optionGroups: z.array(optionGroupSchema).min(2).optional(),
    topicId: idSchema.nullish().transform((value) => value ?? null),
  })
  .superRefine((q, ctx) => {
    if (!q.optionGroups) return;
    const ids = q.optionGroups.map((g) => g.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['optionGroups'], message: 'Skupiny se opakují.' });
    }
    const union = q.optionGroups.flatMap((g) => g.options);
    if (union.join() !== q.options.join()) {
      ctx.addIssue({
        code: 'custom',
        path: ['optionGroups'],
        message: 'Skupiny musí dohromady dávat přesně `options` ve stejném pořadí.',
      });
    }
  });

export const sectionSchema = z.strictObject({
  id: idSchema,
  title: nonEmptyString,
  order: positiveInt,
  /** `null` = limit není ověřen (nikoli „bez limitu“). */
  timeLimitSeconds: positiveInt.nullish().transform((value) => value ?? null),
  questions: z.array(questionSchema),
});

export const metadataSchema = z.strictObject({
  source: nonEmptyString,
  verified: z.boolean(),
  date: dateSchema.nullish().transform((value) => value ?? null),
  dateLabel: optionalText,
  variant: optionalText,
});

export const answerKeyRefSchema = z.strictObject({
  file: z.literal('answer-key.json'),
  status: z.enum(['unverified', 'verified']),
});

export const explanationsRefSchema = z.strictObject({
  file: z.literal('explanations.json'),
});

export const testDefinitionSchema = z
  .strictObject({
    schemaVersion: z.literal(TEST_SCHEMA_VERSION),
    id: idSchema,
    contentVersion: nonEmptyString,
    title: nonEmptyString,
    metadata: metadataSchema,
    sections: z.array(sectionSchema),
    answerKey: answerKeyRefSchema.nullish().transform((value) => value ?? null),
    explanations: explanationsRefSchema.nullish().transform((value) => value ?? null),
    /** `null` = bodování není doložené a výsledek se nepočítá. */
    scoring: scoringSchema.nullish().transform((value) => value ?? null),
  })
  .superRefine((test, ctx) => {
    const grouped = test.sections.some((s) => s.questions.some((q) => q.optionGroups));
    if (test.scoring && grouped && !test.scoring.multiGroup)
      ctx.addIssue({
        code: 'custom',
        path: ['scoring', 'multiGroup'],
        message: 'Test má otázky se skupinami možností, bodování pro ně ale chybí.',
      });
    const sectionIds = new Set<string>();
    const sectionOrders = new Set<number>();
    const questionIds = new Set<string>();
    const images = new Set<string>();
    const shared = new Set(
      test.sections.flatMap((s) =>
        s.questions.flatMap((q) => (q.sharedImages ?? []).map((i) => i.replace(/^\.\//, ''))),
      ),
    );
    test.sections.forEach((section, si) => {
      if (sectionIds.has(section.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sections', si, 'id'],
          message: 'Duplicitní id oddílu.',
        });
      }
      sectionIds.add(section.id);
      if (sectionOrders.has(section.order)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sections', si, 'order'],
          message: 'Duplicitní pořadí oddílu.',
        });
      }
      sectionOrders.add(section.order);
      const orders = new Set<number>();
      section.questions.forEach((question, qi) => {
        const at = ['sections', si, 'questions', qi];
        if (questionIds.has(question.id)) {
          ctx.addIssue({
            code: 'custom',
            path: [...at, 'id'],
            message: 'Duplicitní id otázky v testu.',
          });
        }
        questionIds.add(question.id);
        if (orders.has(question.order)) {
          ctx.addIssue({
            code: 'custom',
            path: [...at, 'order'],
            message: 'Duplicitní pořadí otázky v oddílu.',
          });
        }
        orders.add(question.order);
        const image = question.image.replace(/^\.\//, '');
        if (shared.has(image)) {
          ctx.addIssue({
            code: 'custom',
            path: [...at, 'image'],
            message: 'Obrázek otázky je zároveň společným zadáním.',
          });
        }
        if (images.has(image)) {
          ctx.addIssue({
            code: 'custom',
            path: [...at, 'image'],
            message: 'Obrázek je použit u více otázek.',
          });
        }
        images.add(image);
      });
    });
  });

export type TestDefinition = z.output<typeof testDefinitionSchema>;
export type TestSection = TestDefinition['sections'][number];
export type TestQuestion = TestSection['questions'][number];

export function parseTestDefinition(raw: unknown): ParseResult<TestDefinition> {
  return parseVersioned(testDefinitionSchema, raw, TEST_SCHEMA_VERSION, 'test.json');
}

/** Skupiny možností otázky; otázka bez `optionGroups` má jednu skupinu se všemi možnostmi. */
export function groupsOf(question: TestQuestion): OptionGroup[] {
  return question.optionGroups ?? [{ id: 'g1', options: question.options }];
}

export interface FlatQuestion {
  sectionId: string;
  question: TestQuestion;
}

/** Všechny otázky testu v pořadí oddílů a otázek. */
export function flattenQuestions(test: TestDefinition): FlatQuestion[] {
  return [...test.sections]
    .sort((a, b) => a.order - b.order)
    .flatMap((section) =>
      [...section.questions]
        .sort((a, b) => a.order - b.order)
        .map((question) => ({ sectionId: section.id, question })),
    );
}

export function countQuestions(test: TestDefinition): number {
  return test.sections.reduce((sum, section) => sum + section.questions.length, 0);
}

/**
 * Kanonický text obsahu testu, ze kterého se počítá `contentVersion` (spolu s bajty obrázků).
 * Zahrnuje POUZE to, na co se klíč váže: oddíly a otázky (id, pořadí, obrázek, možnosti).
 * Záměrně vynechává název, metadata, časové limity, témata, `scoring`, `answerKey` a `explanations`,
 * takže jejich pozdější doplnění nebo ověření neznehodnotí ověřený klíč. Počítá se z
 * zparsovaného objektu a seřazuje podle `order`, takže nezávisí na pořadí klíčů ani prvků v JSON.
 */
export function contentFingerprint(test: TestDefinition): string {
  const canonical = [...test.sections]
    .sort((a, b) => a.order - b.order)
    .map((section) => ({
      id: section.id,
      order: section.order,
      questions: [...section.questions]
        .sort((a, b) => a.order - b.order)
        .map((q) => ({
          id: q.id,
          order: q.order,
          image: q.image.replace(/^\.\//, ''),
          ...(q.sharedImages
            ? { sharedImages: q.sharedImages.map((i) => i.replace(/^\.\//, '')) }
            : {}),
          options: q.options,
          ...(q.optionGroups ? { optionGroups: q.optionGroups } : {}),
        })),
    }));
  return JSON.stringify(canonical);
}
