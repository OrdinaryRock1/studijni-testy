/** Textové zobrazení časového limitu. `null` znamená „není ověřen“, nikoli „bez limitu“. */
export function formatTimeLimit(seconds: number | null): string {
  if (seconds === null) return 'Časový limit není ověřen';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (rest === 0) return `${minutes} min`;
  return minutes === 0 ? `${rest} s` : `${minutes} min ${rest} s`;
}

/** Zbývající čas jako `mm:ss` (minuty bez převodu na hodiny). */
export function formatClock(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function pluralQuestions(count: number): string {
  if (count === 1) return '1 otázka';
  if (count >= 2 && count <= 4) return `${count} otázky`;
  return `${count} otázek`;
}

const dateTime = new Intl.DateTimeFormat('cs', { dateStyle: 'medium', timeStyle: 'short' });
export const formatDateTime = (ms: number): string => dateTime.format(ms);

export const pluralAttempts = (count: number): string =>
  `${count} ${count === 1 ? 'pokus' : count >= 2 && count <= 4 ? 'pokusy' : 'pokusů'}`;

const percentFormat = new Intl.NumberFormat('cs', { maximumFractionDigits: 1 });
export const formatPercent = (value: number | null): string =>
  value === null ? '–' : `${percentFormat.format(value)} %`;

/** Čas na otázku; `null` = neměřeno (nikdy nula). */
export function formatDuration(ms: number | null): string {
  if (ms === null) return 'neměřeno';
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return 'méně než 1 s';
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}
