import type { AttemptMode } from '../../domain/attempt';

export const MODE_LABELS: Record<AttemptMode, string> = {
  full_test: 'celý test',
  section: 'samostatný oddíl',
  untimed_practice: 'procvičování bez limitu',
  random_practice: 'náhodný výběr',
  wrong_answers: 'chybné otázky',
};
