import { z } from 'zod';
import { checkAnswerKey, parseAnswerKey, type AnswerKey } from './answerKey';
import { PRACTICE_TEST_ID } from './attempt';
import { computeContentVersion, imagePaths } from './contentVersion';
import { sniffImage, typeOfPath } from './imageType';
import { formatMegabytes, LIMITS } from './limits';
import { countQuestions, parseTestDefinition, type TestDefinition } from './testDefinition';

// Výchozí hlášky Zod (např. „očekáván řetězec“) česky.
z.config(z.locales.cs());

/** Ověřený test se vším, co se ukládá. JSON texty zůstávají doslova, aby je export vrátil stejné. */
export interface TestPackage {
  test: TestDefinition;
  key: AnswerKey;
  testJson: string;
  keyJson: string;
  /** Cesta (`questions/…`) → obsah. */
  images: Map<string, Uint8Array>;
}

export type PackageResult = { ok: true; package: TestPackage } | { ok: false; errors: string[] };

const MAX_ERRORS = 15;

/** Text JSON souboru; `null` = není to platný UTF-8 JSON. Chyba nikdy necituje obsah (klíč!). */
function readJson(bytes: Uint8Array): { text: string; value: unknown } | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, value: JSON.parse(text.replace(/^\uFEFF/, '')) as unknown };
  } catch {
    return null;
  }
}

/** Podmínky, bez kterých by šel test uložit, ale nešel by spustit nebo vyhodnotit. */
function runnableProblems(test: TestDefinition): string[] {
  const errors: string[] = [];
  if (test.id === PRACTICE_TEST_ID)
    errors.push(`ID „${PRACTICE_TEST_ID}“ je vyhrazené pro procvičování.`);
  if (countQuestions(test) === 0) errors.push('Test nemá žádnou otázku.');
  if (countQuestions(test) > LIMITS.questions)
    errors.push(`Test má víc než ${LIMITS.questions} otázek.`);
  if (!test.metadata.verified) errors.push('Test má neověřená metadata (metadata.verified).');
  for (const s of test.sections)
    if (s.questions.length > 0 && s.timeLimitSeconds === null)
      errors.push(`Oddíl „${s.title}“ nemá časový limit.`);
  if (!test.scoring) errors.push('Test nemá bodování.');
  if (test.explanations) errors.push('Soubory s vysvětlením aplikace nepodporuje.');
  return errors;
}

/**
 * Jediná brána, kterou test vstupuje do úložiště: import ZIPu i vytvoření ze screenshotů.
 * `files` jsou cesty relativní ke složce testu. Buď projde všechno, nebo se nic neuloží.
 */
export async function validatePackage(
  files: ReadonlyMap<string, Uint8Array>,
): Promise<PackageResult> {
  const fail = (errors: string[]): PackageResult => ({
    ok: false,
    errors:
      errors.length > MAX_ERRORS
        ? [...errors.slice(0, MAX_ERRORS), `… a dalších ${errors.length - MAX_ERRORS} chyb.`]
        : errors,
  });

  const testFile = files.get('test.json');
  if (!testFile) return fail(['Chybí soubor test.json.']);
  if (testFile.length > LIMITS.jsonBytes) return fail(['Soubor test.json je příliš velký.']);
  const testJson = readJson(testFile);
  if (!testJson) return fail(['test.json není platný JSON v UTF-8.']);
  const parsedTest = parseTestDefinition(testJson.value);
  if (!parsedTest.ok) return fail(parsedTest.errors.map((e) => `test.json – ${e}`));
  const test = parsedTest.data;
  const unusable = runnableProblems(test);
  if (unusable.length) return fail(unusable);

  const keyFile = files.get('answer-key.json');
  if (!keyFile) return fail(['Chybí soubor answer-key.json se správnými odpověďmi.']);
  if (keyFile.length > LIMITS.jsonBytes) return fail(['Soubor answer-key.json je příliš velký.']);
  const keyJson = readJson(keyFile);
  if (!keyJson) return fail(['answer-key.json není platný JSON v UTF-8.']);
  const parsedKey = parseAnswerKey(keyJson.value);
  if (!parsedKey.ok) return fail(parsedKey.errors.map((e) => `answer-key.json – ${e}`));
  const check = checkAnswerKey(test, parsedKey.data);
  if (!check.usable) return fail(check.reasons);

  const errors: string[] = [];
  const images = new Map<string, Uint8Array>();
  let total = 0;
  for (const path of new Set(imagePaths(test))) {
    const bytes = files.get(path);
    if (!bytes) {
      errors.push(`Chybí obrázek ${path}.`);
      continue;
    }
    if (bytes.length > LIMITS.imageBytes)
      errors.push(`Obrázek ${path} je větší než ${formatMegabytes(LIMITS.imageBytes)}.`);
    const type = sniffImage(bytes);
    if (!type) errors.push(`Soubor ${path} není obrázek PNG, JPEG ani WebP.`);
    else if (type !== typeOfPath(path))
      errors.push(`Přípona souboru ${path} neodpovídá jeho obsahu.`);
    total += bytes.length;
    images.set(path, bytes);
  }
  if (total > LIMITS.totalImageBytes)
    errors.push(`Obrázky mají dohromady víc než ${formatMegabytes(LIMITS.totalImageBytes)}.`);
  for (const path of files.keys())
    if (path !== 'test.json' && path !== 'answer-key.json' && !images.has(path))
      errors.push(`Soubor ${path} do testu nepatří (test.json ho neuvádí).`);
  if (errors.length) return fail(errors);

  if ((await computeContentVersion(test, images)) !== test.contentVersion)
    return fail([
      'Obsah testu neodpovídá údaji contentVersion: otázky nebo obrázky se od vytvoření klíče změnily.',
    ]);

  return {
    ok: true,
    package: { test, key: parsedKey.data, testJson: testJson.text, keyJson: keyJson.text, images },
  };
}

/** Soubory testu tak, jak patří do ZIPu. */
export function packageFiles(pkg: {
  testJson: string;
  keyJson: string;
  images: ReadonlyMap<string, Uint8Array>;
}): Map<string, Uint8Array> {
  const encode = (text: string) => new TextEncoder().encode(text);
  return new Map([
    ['test.json', encode(pkg.testJson)],
    ['answer-key.json', encode(pkg.keyJson)],
    ...pkg.images,
  ]);
}
