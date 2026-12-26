import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { ThemeSwitcher } from '../components/layout/ThemeSwitcher';
import { createRepository, type Repository } from '../data/db/repository';
import { useTheme } from '../hooks/useTheme';
import { THEME_STORAGE_KEY } from '../lib/theme';
import { makeLocks, stubContent, stubDrafts } from '../test/fixtures';
import { ServicesContext } from './services-context';
import { ThemeProvider } from './ThemeProvider';

let repository: Repository;
beforeEach(() => {
  repository = createRepository({ factory: new IDBFactory() });
});
const Errors = () => <p>{useTheme().saveError}</p>;
const show = () =>
  render(
    <ServicesContext.Provider
      value={{
        repository,
        locks: makeLocks(),
        now: () => 7,
        loadKey: () => Promise.reject(new Error('nepoužije se')),
        download: () => {},
        content: stubContent(),
        drafts: stubDrafts(),
      }}
    >
      <ThemeProvider>
        <ThemeSwitcher />
        <Errors />
      </ThemeProvider>
    </ServicesContext.Provider>,
  );
const dark = () => document.documentElement.classList.contains('dark');

it('databáze má přednost před zrcadlem a zrcadlo se srovná', async () => {
  await repository.saveSettings({ key: 'app', schemaVersion: 1, theme: 'dark', updatedAt: 1 });
  localStorage.setItem(THEME_STORAGE_KEY, 'light');
  show();
  await waitFor(() => expect(dark()).toBe(true));
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
});

it('dřívější volba z localStorage se přesune, výchozí se nezapisuje', async () => {
  localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  const { unmount } = show();
  await waitFor(async () => expect((await repository.loadSettings())?.theme).toBe('dark'));
  unmount();
  localStorage.clear();
  repository = createRepository({ factory: new IDBFactory() });
  const save = vi.spyOn(repository, 'saveSettings');
  const load = vi.spyOn(repository, 'loadSettings');
  show();
  await load.mock.results[0]!.value;
  expect(save).not.toHaveBeenCalled();
});

it('volba uživatele zapíše obě místa a pozdní načtení ji nepřepíše', async () => {
  let finish: (value: null) => void = () => {};
  vi.spyOn(repository, 'loadSettings').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve as typeof finish;
    }),
  );
  show();
  await userEvent.click(screen.getByRole('radio', { name: 'Tmavý' }));
  finish(null);
  vi.mocked(repository.loadSettings).mockRestore();
  await waitFor(async () =>
    expect(await repository.loadSettings()).toMatchObject({ theme: 'dark', updatedAt: 7 }),
  );
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  expect(dark()).toBe(true);
});

it('selhání zápisu je vidět', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(repository, 'saveSettings').mockRejectedValue(new Error('plný disk'));
  show();
  await userEvent.click(screen.getByRole('radio', { name: 'Tmavý' }));
  expect(await screen.findByText(/nepodařilo uložit/)).toBeInTheDocument();
  log.mockRestore();
});
