import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  applyTheme,
  parseThemePreference,
  readStoredTheme,
  resolveTheme,
  storeTheme,
} from './theme';

describe('theme', () => {
  it('výchozí téma je světlé', () => {
    expect(DEFAULT_THEME).toBe('light');
    expect(parseThemePreference(null)).toBe('light');
    expect(parseThemePreference(undefined)).toBe('light');
  });

  it('neznámou hodnotu nahradí výchozí', () => {
    expect(parseThemePreference('neon')).toBe('light');
    expect(parseThemePreference(42)).toBe('light');
  });

  it('přijme light, dark a system', () => {
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference('light')).toBe('light');
  });

  it('systémové téma následuje preferenci systému', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('applyTheme přepíná třídu dark na kořenovém elementu', () => {
    applyTheme('dark');
    expect(document.documentElement).toHaveClass('dark');
    applyTheme('light');
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('uloží a načte volbu, poškozené úložiště vede na výchozí', () => {
    expect(storeTheme('dark')).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(readStoredTheme()).toBe('dark');

    const broken = {
      getItem: () => {
        throw new Error('blokováno');
      },
      setItem: () => {
        throw new Error('blokováno');
      },
    };
    expect(readStoredTheme(broken)).toBe('light');
    expect(storeTheme('dark', broken)).toBe(false);
  });
});
