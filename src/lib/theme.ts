/**
 * Čistá logika tématu bez závislosti na Reactu.
 * Klíč a hodnoty musí zůstat shodné s inline skriptem v index.html.
 */
export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'studijni-testy:theme';
export const DEFAULT_THEME: ThemePreference = 'light';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system'];

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && (THEME_PREFERENCES as readonly string[]).includes(value);
}

/** Neznámá nebo chybějící hodnota vede na výchozí (světlé) téma. */
export function parseThemePreference(value: unknown): ThemePreference {
  return isThemePreference(value) ? value : DEFAULT_THEME;
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

export function applyTheme(resolved: ResolvedTheme, root: HTMLElement = document.documentElement) {
  root.classList.toggle('dark', resolved === 'dark');
}

/*
 * Zdrojem pravdy je `settings` v IndexedDB. `localStorage` je jen zrcadlo pro inline skript
 * v index.html, který musí téma znát ještě před vykreslením (IndexedDB je asynchronní).
 */

/** Uložená hodnota zrcadla, nebo `null`, když žádná platná není. */
export function readThemeMirror(
  storage: Pick<Storage, 'getItem'> = localStorage,
): ThemePreference | null {
  try {
    const value = storage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(value) ? value : null;
  } catch {
    return null;
  }
}

export function readStoredTheme(storage: Pick<Storage, 'getItem'> = localStorage): ThemePreference {
  try {
    return parseThemePreference(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function storeTheme(
  preference: ThemePreference,
  storage: Pick<Storage, 'setItem'> = localStorage,
): boolean {
  try {
    storage.setItem(THEME_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

export function clearStoredTheme(storage: Pick<Storage, 'removeItem'> = localStorage): void {
  try {
    storage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // zrcadlo je jen pohodlí
  }
}
