import { z } from 'zod';
import {
  isSelectionMode,
  parseAttempt,
  responseSchema,
  type Attempt,
  type QuestionResponse,
} from './attempt';
import { attemptResultSchema, type AttemptResult } from './evaluation';
import { isoDateTime } from './ids';
import { formatIssues } from './parse';
import { settingsSchema, type AppSettings } from './settings';
import { timingSchema, type QuestionTiming } from './timing';

/**
 * Záloha uživatelských dat: pokusy, odpovědi, časy, nastavení a (od verze 2) uložené SOUČTY
 * výsledků celých testů a oddílů, protože u starší verze obsahu je nejde spočítat znovu. Správné
 * odpovědi ani stavy po otázkách v ní nejsou (s vlastní odpovědí by šly odpovědi klíče dopočítat).
 */
export const BACKUP_SCHEMA_VERSION = 2;
export const BACKUP_APP = 'studijni-testy';
/**
 * Označení záloh z předchozí místní verze aplikace. Jen se čte, aby šly výsledky přenést;
 * nové zálohy ho nepoužívají.
 */
export const LEGACY_BACKUP_APP = 'scio-osp-practice';
export const BACKUP_LIMITS = {
  bytes: 20 * 1024 * 1024,
  attempts: 5000,
  responses: 200_000,
  timings: 200_000,
};
/** Výsledek v záloze: bez stavů po otázkách. Soubor, který je obsahuje, se odmítne. */
const storedTotalsSchema = attemptResultSchema.omit({ outcomes: true });
/** Po tolika dokončených pokusech od poslední zálohy se připomene další. */
export const BACKUP_REMINDER_AFTER = 5;

export interface UserData {
  settings: AppSettings | null;
  attempts: Attempt[];
  responses: QuestionResponse[];
  timings: QuestionTiming[];
  results: AttemptResult[];
}
export interface Backup extends UserData {
  app: typeof BACKUP_APP;
  backupSchemaVersion: typeof BACKUP_SCHEMA_VERSION;
  exportedAt: string;
}

const envelopeSchema = z.strictObject({
  app: z.enum([BACKUP_APP, LEGACY_BACKUP_APP]),
  backupSchemaVersion: z.union([z.literal(1), z.literal(BACKUP_SCHEMA_VERSION)]),
  exportedAt: isoDateTime,
  settings: z.unknown(),
  attempts: z.array(z.unknown()).max(BACKUP_LIMITS.attempts),
  responses: z.array(z.unknown()).max(BACKUP_LIMITS.responses),
  timings: z.array(z.unknown()).max(BACKUP_LIMITS.timings),
  /** Verze 1 výsledky neměla. */
  results: z.array(z.unknown()).max(BACKUP_LIMITS.attempts).optional(),
});

export function createBackup(data: UserData, now: number): Backup {
  return {
    app: BACKUP_APP,
    backupSchemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: data.settings,
    attempts: data.attempts,
    responses: data.responses,
    timings: data.timings,
    results: exportedTotals(data),
  };
}

/** Jen celé testy a oddíly: součet malého výběru otázek by prozradil, co bylo správně. */
function exportedTotals({ attempts, results }: UserData): AttemptResult[] {
  const scored = new Set(attempts.filter((a) => !isSelectionMode(a.mode)).map((a) => a.id));
  return results
    .filter((r) => scored.has(r.attemptId))
    .map((r) => {
      const totals = { ...r };
      delete totals.outcomes;
      return totals;
    });
}

export const serializeBackup = (backup: Backup): string => JSON.stringify(backup);

export const backupFileName = (now: number): string =>
  `studijni-testy-zaloha-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;

export type BackupParse = { ok: true; backup: Backup } | { ok: false; errors: string[] };

const fail = (...errors: string[]): BackupParse => ({ ok: false, errors });

/** Ověří CELÝ soubor dřív, než se cokoli zapíše. Jediná chyba = soubor se odmítne. */
export function parseBackup(text: string): BackupParse {
  if (text.length > BACKUP_LIMITS.bytes) return fail('Soubor je větší než 20 MB.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('Soubor není platný JSON (může být poškozený nebo neúplný).');
  }
  const app = typeof raw === 'object' && raw !== null ? (raw as { app?: unknown }).app : null;
  if (app !== BACKUP_APP && app !== LEGACY_BACKUP_APP)
    return fail('Soubor není záloha této aplikace.');
  const version = (raw as { backupSchemaVersion?: unknown }).backupSchemaVersion;
  if (typeof version === 'number' && version > BACKUP_SCHEMA_VERSION)
    return fail(
      `Zálohu vytvořila novější verze aplikace (verze zálohy ${version}, podporovaná je ${BACKUP_SCHEMA_VERSION}).`,
    );
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return fail(...formatIssues(envelope.error));
  const file = envelope.data;

  const errors: string[] = [];
  const add = (message: string) => {
    if (errors.length < 15) errors.push(message);
  };

  let settings: AppSettings | null = null;
  if (file.settings !== null) {
    const parsed = settingsSchema.safeParse(file.settings);
    if (parsed.success) settings = parsed.data;
    else add('Nastavení v záloze je neplatné.');
  }

  const attempts = new Map<string, Attempt>();
  file.attempts.forEach((item, i) => {
    const parsed = parseAttempt(item);
    if (!parsed.ok) add(`Pokus ${i + 1}: ${parsed.errors[0]}`);
    else if (attempts.has(parsed.data.id)) add(`Pokus ${i + 1}: opakované id.`);
    else attempts.set(parsed.data.id, parsed.data);
  });

  const questionOf = (attemptId: string, questionId: string) => {
    for (const section of attempts.get(attemptId)?.sections ?? []) {
      const question = section.questions.find((q) => q.questionId === questionId);
      if (question) return { section, question };
    }
    return null;
  };

  const responses = new Map<string, QuestionResponse>();
  file.responses.forEach((item, i) => {
    const parsed = responseSchema.safeParse(item);
    if (!parsed.success) return add(`Odpověď ${i + 1}: neplatný záznam.`);
    const r = parsed.data;
    const found = questionOf(r.attemptId, r.questionId);
    if (!found || found.section.sectionId !== r.sectionId)
      return add(`Odpověď ${i + 1}: nepatří k žádnému pokusu v záloze.`);
    const valid = Object.entries(r.answers).every(([groupId, label]) =>
      found.question.groups.find((g) => g.id === groupId)?.options.includes(label),
    );
    if (!valid) return add(`Odpověď ${i + 1}: není mezi možnostmi otázky.`);
    const key = `${r.attemptId}/${r.questionId}`;
    if (responses.has(key)) return add(`Odpověď ${i + 1}: opakovaný záznam.`);
    responses.set(key, r);
  });

  const timings = new Map<string, QuestionTiming>();
  file.timings.forEach((item, i) => {
    const parsed = timingSchema.safeParse(item);
    if (!parsed.success) return add(`Čas ${i + 1}: neplatný záznam.`);
    const t = parsed.data;
    const key = `${t.attemptId}/${t.questionId}`;
    if (!questionOf(t.attemptId, t.questionId) || timings.has(key))
      return add(`Čas ${i + 1}: nepatří k pokusu v záloze nebo se opakuje.`);
    timings.set(key, t);
  });

  const results = new Map<string, AttemptResult>();
  (file.results ?? []).forEach((item, i) => {
    const parsed = storedTotalsSchema.safeParse(item);
    if (!parsed.success) return add(`Výsledek ${i + 1}: neplatný záznam.`);
    const r = parsed.data;
    const attempt = attempts.get(r.attemptId);
    if (
      !attempt ||
      !finished(attempt) ||
      attempt.testId !== r.testId ||
      attempt.testContentVersion !== r.testContentVersion ||
      results.has(r.attemptId)
    )
      return add(`Výsledek ${i + 1}: nepatří k odevzdanému pokusu v záloze nebo se opakuje.`);
    results.set(r.attemptId, r);
  });

  if (errors.length) return fail(...errors);
  return {
    ok: true,
    backup: {
      app: BACKUP_APP,
      backupSchemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: file.exportedAt,
      settings,
      attempts: [...attempts.values()],
      responses: [...responses.values()],
      timings: [...timings.values()],
      results: [...results.values()],
    },
  };
}

const finished = (a: Attempt) => a.status === 'submitted' || a.status === 'auto_submitted';

export interface MergePlan {
  /** Pokusy, které v prohlížeči nejsou. */
  add: string[];
  /** Místní rozpracovaný pokus, který je v záloze už odevzdaný: převezme se ze zálohy. */
  update: string[];
  /** Už uložené pokusy; místní verze zůstane (`differs` = v záloze se liší). */
  keep: string[];
  differs: string[];
}

/**
 * Sloučení po celých pokusech (pokus, jeho odpovědi a časy), nikdy po kouskách. Dokončený pokus se
 * nikdy nepřepíše rozpracovaným.
 */
export function planMerge(local: readonly Attempt[], incoming: readonly Attempt[]): MergePlan {
  const byId = new Map(local.map((a) => [a.id, a]));
  const plan: MergePlan = { add: [], update: [], keep: [], differs: [] };
  for (const a of incoming) {
    const mine = byId.get(a.id);
    if (!mine) plan.add.push(a.id);
    else if (mine.status === 'in_progress' && finished(a)) plan.update.push(a.id);
    else {
      plan.keep.push(a.id);
      if (JSON.stringify(mine) !== JSON.stringify(a)) plan.differs.push(a.id);
    }
  }
  return plan;
}

/** Kolik dokončených pokusů přibylo od poslední zálohy. */
export function notBackedUp(attempts: readonly Attempt[], backedUp: readonly string[]): number {
  const known = new Set(backedUp);
  return attempts.filter((a) => finished(a) && !known.has(a.id)).length;
}
