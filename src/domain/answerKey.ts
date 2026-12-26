import { z } from 'zod';
import { idSchema, isoDateTime, nonEmptyString } from './ids';
import { parseVersioned, type ParseResult } from './parse';
import { flattenQuestions, optionLabelSchema, type TestDefinition } from './testDefinition';

export const ANSWER_KEY_SCHEMA_VERSION = 1;

/* ------------------------------------------------------------------ */
/* answer-key.json                                                     */
/* ------------------------------------------------------------------ */

export const answerKeySchema = z
  .strictObject({
    schemaVersion: z.literal(ANSWER_KEY_SCHEMA_VERSION),
    testId: idSchema,
    /** `contentVersion` testu, vůči kterému byl klíč ověřen. */
    testContentVersion: nonEmptyString,
    keyVersion: nonEmptyString,
    status: z.enum(['unverified', 'verified']),
    verifiedAt: isoDateTime.nullable(),
    /** Jedna odpověď, nebo u otázky se skupinami možností odpověď za každou skupinu. */
    answers: z.record(
      idSchema,
      z.union([optionLabelSchema, z.record(idSchema, optionLabelSchema)]),
    ),
  })
  .superRefine((key, ctx) => {
    if (key.status === 'verified' && key.verifiedAt === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['verifiedAt'],
        message: 'Ověřený klíč musí mít čas ověření.',
      });
    }
    if (key.status === 'unverified' && key.verifiedAt !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['verifiedAt'],
        message: 'Neověřený klíč nesmí mít čas ověření.',
      });
    }
  });

export type AnswerKey = z.output<typeof answerKeySchema>;

export function parseAnswerKey(raw: unknown): ParseResult<AnswerKey> {
  return parseVersioned(answerKeySchema, raw, ANSWER_KEY_SCHEMA_VERSION, 'answer-key.json');
}

export interface KeyCoverage {
  total: number;
  covered: number;
  /** Otázky testu, které klíč neobsahuje. */
  missing: string[];
  /** Otázky v klíči, které v testu neexistují. */
  unknown: string[];
}

export interface KeyCheck {
  /** Klíč lze použít k vyhodnocení. Pravidlo je záměrně konzervativní. */
  usable: boolean;
  /** Důvody, proč klíč nelze použít (prázdné, pokud je použitelný). */
  reasons: string[];
  coverage: KeyCoverage | null;
}

/**
 * Pravidlo použitelnosti klíče. Klíč je použitelný jen tehdy, když:
 *  1. test i klíč mají stav `verified`,
 *  2. `testId` a `testContentVersion` klíče odpovídají testu,
 *  3. každá odpověď patří k existující otázce a je jednou z jejích možností,
 *  4. klíč pokrývá všechny otázky testu.
 * Částečný klíč se nikdy nepoužije. Důvody nikdy neobsahují písmeno odpovědi (jdou do logu i UI).
 */
export function checkAnswerKey(test: TestDefinition, key: AnswerKey | null): KeyCheck {
  const reasons: string[] = [];

  if (!test.answerKey) {
    return { usable: false, reasons: ['Klíč odpovědí není k dispozici.'], coverage: null };
  }
  if (test.answerKey.status !== 'verified') {
    reasons.push('Definice testu neoznačuje klíč jako ověřený.');
  }
  if (!key) {
    reasons.push('Soubor klíče odpovědí nebyl načten.');
    return { usable: false, reasons, coverage: null };
  }
  if (key.status !== 'verified') reasons.push('Klíč odpovědí není ověřený.');
  if (key.testId !== test.id) reasons.push('Klíč patří k jinému testu.');
  if (key.testContentVersion !== test.contentVersion) {
    reasons.push('Klíč byl ověřen vůči jiné verzi obsahu testu.');
  }

  const questions = new Map(flattenQuestions(test).map((q) => [q.question.id, q.question]));
  const missing: string[] = [];
  for (const id of questions.keys()) if (!(id in key.answers)) missing.push(id);
  const unknown: string[] = [];
  for (const [id, answer] of Object.entries(key.answers)) {
    const question = questions.get(id);
    if (!question) {
      unknown.push(id);
      continue;
    }
    const groups = question.optionGroups;
    if (!groups) {
      if (typeof answer !== 'string') {
        reasons.push(`Otázka ${id} nemá skupiny možností, klíč ale uvádí odpovědi po skupinách.`);
      } else if (!question.options.includes(answer)) {
        reasons.push(`Odpověď v klíči u otázky ${id} není mezi jejími možnostmi.`);
      }
      continue;
    }
    if (typeof answer === 'string') {
      reasons.push(`Otázka ${id} má skupiny možností, klíč ale uvádí jedinou odpověď.`);
      continue;
    }
    for (const group of groups) {
      const value = answer[group.id];
      if (value === undefined)
        reasons.push(`Klíč u otázky ${id} nemá odpověď pro skupinu ${group.id}.`);
      else if (!group.options.includes(value)) {
        reasons.push(`Odpověď v klíči u otázky ${id} není ve skupině ${group.id}.`);
      }
    }
    for (const groupId of Object.keys(answer)) {
      if (!groups.some((g) => g.id === groupId)) {
        reasons.push(`Klíč u otázky ${id} obsahuje neznámou skupinu ${groupId}.`);
      }
    }
  }
  if (missing.length) reasons.push(`Klíč nepokrývá ${missing.length} z ${questions.size} otázek.`);
  if (unknown.length) reasons.push(`Klíč obsahuje ${unknown.length} neznámých otázek.`);

  return {
    usable: reasons.length === 0,
    reasons,
    coverage: {
      total: questions.size,
      covered: questions.size - missing.length,
      missing,
      unknown,
    },
  };
}
