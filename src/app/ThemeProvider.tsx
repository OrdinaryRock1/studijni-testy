import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SETTINGS_SCHEMA_VERSION } from '../data/db/repository';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  clearStoredTheme,
  isThemePreference,
  readStoredTheme,
  readThemeMirror,
  resolveTheme,
  storeTheme,
  type ThemePreference,
} from '../lib/theme';
import { useServices } from './services-context';
import { ThemeContext } from './theme-context';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { repository, now } = useServices();
  const [preference, setPreferenceState] = useState<ThemePreference>(() => readStoredTheme());
  const [prefersDark, setPrefersDark] = useState<boolean>(systemPrefersDark);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(DARK_QUERY);
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const resolved = resolveTheme(preference, prefersDark);

  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);

  const [saveError, setSaveError] = useState<string | null>(null);
  /** Uživatel už téma změnil: pozdější načtení z databáze ho nesmí přepsat. */
  const chosen = useRef(false);
  const save = useCallback(
    (theme: ThemePreference) =>
      repository
        .saveSettings({
          key: 'app',
          schemaVersion: SETTINGS_SCHEMA_VERSION,
          theme,
          updatedAt: now(),
        })
        .then(
          () => setSaveError(null),
          (error: unknown) => {
            console.error('Nastavení se nepodařilo uložit.', error);
            setSaveError(
              'Volbu vzhledu se nepodařilo uložit do databáze. Platí jen v této záložce.',
            );
          },
        ),
    [repository, now],
  );

  useEffect(() => {
    let cancelled = false;
    repository.loadSettings().then(
      (settings) => {
        if (cancelled || chosen.current) return;
        if (settings) {
          setPreferenceState(settings.theme);
          storeTheme(settings.theme);
          return;
        }
        // Jednorázový přesun volby z doby, kdy byla jen v localStorage. Výchozí hodnota se nezapisuje.
        const mirror = readThemeMirror();
        if (mirror) void save(mirror);
      },
      (error: unknown) => {
        console.error('Nastavení se nepodařilo načíst.', error);
        if (!cancelled) setSaveError('Uložené nastavení se nepodařilo načíst z databáze.');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [repository, save]);

  /** Po importu nebo resetu: převezme stav z databáze; bez záznamu se vrátí výchozí vzhled. */
  const syncFromStore = useCallback(async () => {
    const settings = await repository.loadSettings();
    chosen.current = false;
    if (settings) {
      setPreferenceState(settings.theme);
      storeTheme(settings.theme);
    } else {
      clearStoredTheme();
      setPreferenceState(readStoredTheme());
    }
  }, [repository]);

  // Změna v jiné záložce přijde přes zrcadlo.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY && isThemePreference(event.newValue))
        setPreferenceState(event.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      chosen.current = true;
      setPreferenceState(next);
      storeTheme(next);
      void save(next);
    },
    [save],
  );

  const value = useMemo(
    () => ({ preference, resolved, setPreference, saveError, syncFromStore }),
    [preference, resolved, setPreference, saveError, syncFromStore],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
