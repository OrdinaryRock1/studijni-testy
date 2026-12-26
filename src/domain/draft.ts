/**
 * Rozepsaný test ze screenshotů: rozpoznání názvů, kontrola a sestavení souborů testu. Čisté
 * funkce; výsledek prochází stejnou bránou (`validatePackage`) jako nahraný ZIP.
 */
import { computeContentVersion } from './contentVersion';
import { sniffImage, type ImageType } from './imageType';
import { formatMegabytes, LIMITS } from './limits';
import { THIRDS_PER_POINT } from './scoring';
import { OPTION_LABELS, parseTestDefinition, type OptionLabel } from './testDefinition';

export type FileRole = 'question' | 'shared' | 'unknown';

export interface DraftFile {
  id: string;
  name: string;
  size: number;
  role: FileRole;
  /** Číslo otázky (jen `question`). */
  number: number | null;
  /** Rozsah otázek se společným zadáním (jen `shared`). */
  from: number | null;
  to: number | null;
}

export interface DraftSection {
  title: string;
  /** Texty z formuláře; kontrolují se až při sestavení. */
  from: string;
  to: string;
  minutes: string;
}

export interface Draft {
  id: string;
  createdAt: number;
  updatedAt: number;
  title: string;
  optionCount: number;
  /** Otázky se dvěma odpověďmi, např. „7-9, 12“. */
  pairs: string;
  pairSizes: [number, number];
  sections: DraftSection[];
  scoring: { correct: string; wrong: string; unanswered: string; incomplete: string };
  files: DraftFile[];
  /** Id obrázku otázky → písmeno za každou skupinu (`''` = nevyplněno). */
  answers: Record<string, string[]>;
}

export const MAX_NUMBER = 999;

export const emptySection = (): DraftSection => ({ title: '', from: '', to: '', minutes: '' });

export const newDraft = (id: string, now: number): Draft => ({
  id,
  createdAt: now,
  updatedAt: now,
  title: '',
  optionCount: 4,
  pairs: '',
  pairSizes: [4, 4],
  sections: [{ ...emptySection(), title: 'Oddíl 1' }],
  scoring: { correct: '1', wrong: '0', unanswered: '0', incomplete: '0' },
  files: [],
  answers: {},
});

/** Prázdný koncept, do kterého uživatel ještě nic nezadal. */
export const isUntouched = (d: Draft): boolean => d.title === '' && d.files.length === 0;

/* ------------------------------ názvy souborů ------------------------------ */

const EXTENSION = '\\.(?:png|jpe?g|webp)$';
const QUESTION = new RegExp(
  `^(?:(?:otazka|otázka|uloha|úloha|q)[ _-]*)?(\\d{1,3})${EXTENSION}`,
  'i',
);
const SHARED = new RegExp(
  `^text[ _-]*(\\d{1,3})\\s*[-–]\\s*(\\d{1,3})(?:[ _-]+\\d{1,2})?${EXTENSION}`,
  'i',
);

export type Recognized = Pick<DraftFile, 'role' | 'number' | 'from' | 'to'>;

export function recognizeFileName(name: string): Recognized {
  const plain = name.normalize('NFC').trim();
  const unknown: Recognized = { role: 'unknown', number: null, from: null, to: null };
  const question = QUESTION.exec(plain);
  if (question) {
    const number = Number(question[1]);
    return number > 0 ? { ...unknown, role: 'question', number } : unknown;
  }
  const shared = SHARED.exec(plain);
  if (shared) {
    const from = Number(shared[1]);
    const to = Number(shared[2]);
    return from > 0 && to >= from ? { ...unknown, role: 'shared', from, to } : unknown;
  }
  return unknown;
}

/* ------------------------------ vstupy formuláře ------------------------------ */

const wholeNumber = (text: string, max: number): number | null => {
  const n = /^\s*\d+\s*$/.test(text) ? Number(text) : 0;
  return n >= 1 && n <= max ? n : null;
};

/** „7-9, 12“ → 7, 8, 9, 12; `null` = nesrozumitelné. */
export function parseRanges(text: string): number[] | null {
  const found = new Set<number>();
  for (const part of text.split(/[,;]/)) {
    if (part.trim() === '') continue;
    const m = /^\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = Number(m[2] ?? m[1]);
    if (from < 1 || to < from) return null;
    for (let n = from; n <= to; n++) found.add(n);
  }
  return [...found].sort((a, b) => a - b);
}

/** Body („1“, „-1/3“, „0“) v celých třetinách; `null` = neplatné. */
export function parsePoints(text: string): number | null {
  const m = /^\s*([+\-−]?)\s*(\d{1,3})(?:[.,]0+)?(\s*\/\s*3)?\s*$/.exec(text);
  if (!m) return null;
  const value = Number(m[2]) * (m[3] ? 1 : THIRDS_PER_POINT);
  return m[1] === '-' || m[1] === '−' ? -value || 0 : value;
}

/** Výčet čísel pro hlášení; dlouhý se zkrátí. */
export const listNumbers = (numbers: readonly number[]): string =>
  numbers.length > 20
    ? `${numbers.slice(0, 20).join(', ')} a dalších ${numbers.length - 20}`
    : numbers.join(', ');

/* ------------------------------ kontrola ------------------------------ */

export interface DraftQuestion {
  number: number;
  file: DraftFile;
  shared: DraftFile[];
  groups: OptionLabel[][];
  /** Vybraná písmena po skupinách; `''` = chybí. */
  answer: string[];
}

export interface Analysis {
  questions: DraftQuestion[];
  missing: number[];
  duplicates: number[];
  unknown: DraftFile[];
  /** Kvůli čemu test nejde uložit a spustit. */
  problems: string[];
  /** Upozornění, která uložení nebrání. */
  warnings: string[];
}

export function groupsFor(draft: Draft, isPair: boolean): OptionLabel[][] {
  if (!isPair) return [OPTION_LABELS.slice(0, draft.optionCount)];
  const [a, b] = draft.pairSizes;
  return [OPTION_LABELS.slice(0, a), OPTION_LABELS.slice(a, a + b)];
}

export function analyzeDraft(draft: Draft): Analysis {
  const problems: string[] = [];
  const warnings: string[] = [];
  const unknown = draft.files.filter((f) => f.role === 'unknown');

  if (!draft.title.trim()) problems.push('Zadejte název testu.');
  if (unknown.length)
    problems.push(`Nerozpoznané názvy (${unknown.length}): soubory přiřaďte, nebo odeberte.`);

  const valid = (n: number | null): n is number =>
    n !== null && Number.isInteger(n) && n >= 1 && n <= MAX_NUMBER;
  const questionFiles = draft.files.filter((f) => f.role === 'question');
  for (const f of questionFiles)
    if (!valid(f.number)) problems.push(`Soubor „${f.name}“ nemá číslo otázky.`);
  const byNumber = new Map<number, DraftFile[]>();
  for (const f of questionFiles)
    if (valid(f.number)) byNumber.set(f.number, [...(byNumber.get(f.number) ?? []), f]);
  const numbers = [...byNumber.keys()].sort((a, b) => a - b);
  if (numbers.length === 0) problems.push('Nahrajte obrázky otázek.');
  if (numbers.length > LIMITS.questions)
    problems.push(`Test může mít nejvýš ${LIMITS.questions} otázek.`);
  const duplicates = numbers.filter((n) => byNumber.get(n)!.length > 1);
  if (duplicates.length) problems.push(`Duplicitní čísla otázek: ${listNumbers(duplicates)}.`);

  /* oddíly */
  const covered = new Map<number, number>();
  const overlapping = new Set<number>();
  if (draft.sections.length === 0) problems.push('Přidejte alespoň jeden oddíl.');
  draft.sections.forEach((s, i) => {
    const name = s.title.trim() || `Oddíl ${i + 1}`;
    if (!s.title.trim()) problems.push(`${name}: zadejte název oddílu.`);
    if (wholeNumber(s.minutes, 600) === null) problems.push(`${name}: zadejte čas v minutách.`);
    const from = wholeNumber(s.from, MAX_NUMBER);
    const to = wholeNumber(s.to, MAX_NUMBER);
    if (from === null || to === null || to < from) {
      problems.push(`${name}: zadejte rozsah otázek (od–do).`);
      return;
    }
    for (let n = from; n <= to; n++) {
      if (covered.has(n)) overlapping.add(n);
      else covered.set(n, i);
    }
  });
  if (overlapping.size)
    problems.push(`Oddíly se překrývají u otázek ${listNumbers([...overlapping])}.`);

  /* chybějící čísla: podle oddílů, dokud nejsou, podle nejvyššího čísla */
  const max = numbers.at(-1) ?? 0;
  const upToMax = Array.from({ length: max }, (_, i) => i + 1);
  const expected = covered.size ? [...covered.keys()].sort((a, b) => a - b) : upToMax;
  const missing = expected.filter((n) => !byNumber.has(n));
  if (missing.length) problems.push(`Chybí otázky: ${listNumbers(missing)}.`);
  if (covered.size) {
    const outside = numbers.filter((n) => !covered.has(n));
    if (outside.length) problems.push(`Otázky nejsou v žádném oddílu: ${listNumbers(outside)}.`);
    const skipped = upToMax.filter((n) => !covered.has(n) && !byNumber.has(n));
    if (skipped.length) warnings.push(`Číslování přeskakuje: ${listNumbers(skipped)}.`);
  }

  /* možnosti */
  if (draft.optionCount < 2 || draft.optionCount > OPTION_LABELS.length)
    problems.push('Počet možností musí být 2 až 8.');
  const pairs = parseRanges(draft.pairs);
  if (pairs === null) problems.push('Otázky se dvěma odpověďmi zapište např. „7-9, 12“.');
  const pairSet = new Set(pairs ?? []);
  if (pairSet.size) {
    const [a, b] = draft.pairSizes;
    if (a < 2 || b < 2 || a + b > OPTION_LABELS.length)
      problems.push('Obě skupiny musí mít aspoň 2 možnosti a dohromady nejvýš 8 (A–H).');
    const absent = [...pairSet].filter((n) => !byNumber.has(n));
    if (absent.length)
      problems.push(`Otázky se dvěma odpověďmi v testu nejsou: ${listNumbers(absent)}.`);
  }

  /* společná zadání */
  const shared = draft.files
    .filter((f) => f.role === 'shared')
    .sort((a, b) => (a.from ?? 0) - (b.from ?? 0) || a.name.localeCompare(b.name, 'cs'));
  for (const f of shared) {
    if (!valid(f.from) || !valid(f.to) || f.to < f.from)
      problems.push(`Společné zadání „${f.name}“ nemá platný rozsah otázek.`);
    else {
      const absent: number[] = [];
      for (let n = f.from; n <= f.to; n++) if (!byNumber.has(n)) absent.push(n);
      if (absent.length)
        problems.push(
          `Společné zadání „${f.name}“ patří i k otázkám, které chybí: ${listNumbers(absent)}.`,
        );
    }
  }

  /* bodování */
  const correct = parsePoints(draft.scoring.correct);
  const wrong = parsePoints(draft.scoring.wrong);
  if (correct === null || correct <= 0)
    problems.push('Body za správnou odpověď musí být kladné (celé body nebo třetiny).');
  if (wrong === null || wrong > 0)
    problems.push('Body za špatnou odpověď musí být 0 nebo záporné (celé body nebo třetiny).');
  if (parsePoints(draft.scoring.unanswered) === null)
    problems.push('Body za nezodpovězenou otázku zadejte jako číslo nebo třetiny (např. 0).');
  if (pairSet.size && parsePoints(draft.scoring.incomplete) === null)
    problems.push('Body za neúplnou dvojici zadejte jako číslo nebo třetiny (např. 0).');

  const size = draft.files.reduce((sum, f) => sum + f.size, 0);
  if (size > LIMITS.totalImageBytes)
    problems.push(`Obrázky mají dohromady víc než ${formatMegabytes(LIMITS.totalImageBytes)}.`);

  const questions = numbers.map((number): DraftQuestion => {
    const groups = groupsFor(draft, pairSet.has(number));
    return {
      number,
      file: byNumber.get(number)![0]!,
      shared: shared.filter(
        (f) => f.from !== null && f.to !== null && f.from <= number && number <= f.to,
      ),
      groups,
      answer: groups.map((options, i) => {
        const letter = draft.answers[byNumber.get(number)![0]!.id]?.[i] ?? '';
        return (options as string[]).includes(letter) ? letter : '';
      }),
    };
  });
  const unanswered = questions.filter((q) => q.answer.includes('')).map((q) => q.number);
  if (unanswered.length)
    problems.push(`Chybí správné odpovědi u otázek: ${listNumbers(unanswered)}.`);

  return { questions, missing, duplicates, unknown, problems, warnings };
}

/* ------------------------------ klíč z textu ------------------------------ */

export interface KeyText {
  answers: Record<string, string[]>;
  errors: string[];
}

const EXAMPLE = '„1A 2C 3B“, u dvojice odpovědí „7AE“';

/**
 * Přečte klíč zapsaný jako „1A 2C 7AE“. Buď je celý text v pořádku, nebo se nepoužije nic. Hlášení
 * uvádějí jen čísla otázek, ne písmena.
 */
export function parseKeyText(text: string, questions: readonly DraftQuestion[]): KeyText {
  const byNumber = new Map(questions.map((q) => [q.number, q]));
  const token = /(\d{1,3})\s*[.):\-–]?\s*([A-Za-z]+)/g;
  const errors: string[] = [];
  const answers: Record<string, string[]> = {};
  if (!/^[\s,;.|/\-–]*$/.test(text.replace(token, '')))
    errors.push(`Části textu nerozumím. Zapište odpovědi např. ${EXAMPLE}.`);
  for (const match of text.matchAll(token)) {
    const number = Number(match[1]);
    const letters = [...match[2]!.toUpperCase()];
    const question = byNumber.get(number);
    if (!question) {
      errors.push(`Otázka ${number} v testu není.`);
      continue;
    }
    if (answers[number]) errors.push(`Otázka ${number} je v textu dvakrát.`);
    if (letters.length !== question.groups.length) {
      errors.push(
        question.groups.length === 2
          ? `U otázky ${number} jsou potřeba dvě odpovědi (např. „${number}AE“).`
          : `U otázky ${number} smí být jen jedna odpověď.`,
      );
      continue;
    }
    const picked = question.groups.map((options) =>
      letters.filter((l) => (options as string[]).includes(l)),
    );
    if (picked.some((p) => p.length !== 1)) {
      errors.push(
        question.groups.length === 2
          ? `U otázky ${number} musí být jedna odpověď z každé skupiny.`
          : `Odpověď u otázky ${number} není mezi možnostmi.`,
      );
      continue;
    }
    answers[number] = picked.map((p) => p[0]!);
  }
  if (errors.length === 0 && Object.keys(answers).length === 0)
    errors.push(`V textu není žádná odpověď. Zapište je např. ${EXAMPLE}.`);
  return { answers: errors.length ? {} : answers, errors };
}

/* ------------------------------ sestavení testu ------------------------------ */

export function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
}

const testIdOf = (draft: Draft): string =>
  `${slug(draft.title) || 'test'}-${slug(draft.id).replaceAll('-', '').slice(0, 8)}`;

/**
 * Soubory složky testu (`test.json`, `answer-key.json`, obrázky) z konceptu bez problémů. Uživatel
 * JSON nikdy nepíše; `images` jsou bajty podle id souboru konceptu.
 */
export async function buildTestFiles(
  draft: Draft,
  images: ReadonlyMap<string, Uint8Array>,
  now: number,
): Promise<Map<string, Uint8Array>> {
  const { questions, problems } = analyzeDraft(draft);
  if (problems.length) throw new Error(problems.join(' '));

  const files = new Map<string, Uint8Array>();
  const paths = new Map<string, string>();
  const place = (file: DraftFile, stem: string): string => {
    const known = paths.get(file.id);
    if (known) return known;
    const bytes = images.get(file.id);
    const type: ImageType | null = bytes ? sniffImage(bytes) : null;
    if (!bytes || !type) throw new Error(`Obrázek „${file.name}“ se nepodařilo načíst.`);
    let path = `questions/${stem}.${type}`;
    for (let i = 2; files.has(path); i++) path = `questions/${stem}-${i}.${type}`;
    files.set(path, bytes);
    paths.set(file.id, path);
    return path;
  };
  const two = (n: number) => String(n).padStart(2, '0');

  const sectionIds = new Set<string>();
  const sections = draft.sections.map((section, index) => {
    const base = slug(section.title) || `oddil-${index + 1}`;
    let id = base;
    for (let i = 2; sectionIds.has(id); i++) id = `${base}-${i}`;
    sectionIds.add(id);
    const from = Number(section.from);
    const to = Number(section.to);
    return {
      id,
      title: section.title.trim(),
      order: index + 1,
      timeLimitSeconds: Number(section.minutes) * 60,
      questions: questions
        .filter((q) => q.number >= from && q.number <= to)
        .map((q) => ({
          id: `q-${two(q.number)}`,
          order: q.number,
          image: place(q.file, `q-${two(q.number)}`),
          ...(q.shared.length
            ? {
                sharedImages: q.shared.map((f) => place(f, `text-${two(f.from!)}-${two(f.to!)}`)),
              }
            : {}),
          options: q.groups.flat(),
          ...(q.groups.length > 1
            ? { optionGroups: q.groups.map((options, i) => ({ id: `g${i + 1}`, options })) }
            : {}),
        })),
    };
  });

  const correct = parsePoints(draft.scoring.correct)!;
  const wrong = parsePoints(draft.scoring.wrong)!;
  const unanswered = parsePoints(draft.scoring.unanswered)!;
  const paired = questions.some((q) => q.groups.length > 1);
  const incomplete = paired ? parsePoints(draft.scoring.incomplete)! : null;
  const id = testIdOf(draft);
  const test = {
    schemaVersion: 1,
    id,
    contentVersion: 'x',
    title: draft.title.trim(),
    metadata: { source: 'Vytvořeno ze screenshotů', verified: true },
    sections,
    answerKey: { file: 'answer-key.json', status: 'verified' },
    scoring: {
      version: `vlastni-${[correct, wrong, unanswered, incomplete].join('_')}`,
      unit: 'third',
      correct,
      wrong,
      unanswered,
      source: 'Nastaveno při vytvoření testu',
      ...(incomplete === null
        ? {}
        : {
            multiGroup: {
              rule: 'all-or-wrong',
              incomplete,
              note: 'nastaveno při vytvoření testu',
            },
          }),
    },
  };
  const parsed = parseTestDefinition(test);
  if (!parsed.ok) throw new Error(parsed.errors.join(' '));
  test.contentVersion = await computeContentVersion(parsed.data, files);

  const answers = Object.fromEntries(
    questions.map((q) => [
      `q-${two(q.number)}`,
      q.answer.length > 1
        ? Object.fromEntries(q.answer.map((letter, i) => [`g${i + 1}`, letter]))
        : q.answer[0],
    ]),
  );
  const key = {
    schemaVersion: 1,
    testId: id,
    testContentVersion: test.contentVersion,
    keyVersion: `k-${now.toString(36)}`,
    status: 'verified',
    verifiedAt: new Date(now).toISOString(),
    answers,
  };
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 2));
  return new Map([['test.json', encode(test)], ['answer-key.json', encode(key)], ...files]);
}
