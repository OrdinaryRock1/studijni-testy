import { createContext, useContext } from 'react';
import { createClock } from '../lib/clock';
import { createContentStore, type ContentStore } from '../data/db/content';
import { createDraftStore, type DraftStore } from '../data/db/drafts';
import { createRepository } from '../data/db/repository';
import { downloadFile, type BackupServices } from '../services/backup';
import type { EvaluationServices } from '../services/evaluateFinished';
import type { ExamServices } from '../services/examSession';

export type AppServices = ExamServices &
  EvaluationServices &
  BackupServices & { content: ContentStore; drafts: DraftStore };

// Jedny hodiny pro celou stránku: pokus i zámek klíče musí vidět stejný čas.
const clock = createClock();
const content = createContentStore();

/** Výchozí služby. Databáze se otevře až při prvním použití. */
export const defaultServices: AppServices = {
  repository: createRepository(),
  locks: typeof navigator === 'undefined' ? null : (navigator.locks ?? null),
  now: clock.now,
  clockShifted: clock.shifted,
  content,
  drafts: createDraftStore(),
  loadKey: (item) => content.loadKey(item.id),
  download: downloadFile,
};

/** Testy podstrčí vlastní databázi, zámky, hodiny a klíč. */
export const ServicesContext = createContext<AppServices>(defaultServices);
export const useServices = () => useContext(ServicesContext);
