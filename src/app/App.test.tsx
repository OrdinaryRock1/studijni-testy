import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { CatalogProvider } from './CatalogProvider';
import { routes } from './router';
import { ThemeProvider } from './ThemeProvider';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <ThemeProvider>
      <CatalogProvider load={async () => []}>
        <RouterProvider router={router} />
      </CatalogProvider>
    </ThemeProvider>,
  );
}

describe('routing a layout', () => {
  it.each([
    ['/', 'Dashboard'],
    ['/katalog', 'Katalog testů'],
    ['/test', 'Testovací prostředí'],
    ['/vysledky', 'Výsledky'],
    ['/procvicovani', 'Procvičování'],
    ['/nastaveni', 'Nastavení'],
  ])('stránka %s se vykreslí s nadpisem %s', async (path, heading) => {
    renderAt(path);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  });

  it('neznámá cesta zobrazí chybový stav', async () => {
    renderAt('/neexistuje');
    expect(await screen.findByText('Taková stránka neexistuje')).toBeInTheDocument();
  });

  it('hlavní navigace obsahuje všech šest sekcí a označí aktuální stránku', async () => {
    renderAt('/katalog');
    const nav = await screen.findByRole('navigation', { name: 'Hlavní navigace' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual([
      'Dashboard',
      'Katalog',
      'Test',
      'Procvičit',
      'Výsledky',
      'Nastavení',
    ]);
    expect(within(nav).getByRole('link', { name: 'Katalog' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('obsahuje odkaz „Přeskočit na obsah“', async () => {
    renderAt('/');
    expect(await screen.findByRole('link', { name: 'Přeskočit na obsah' })).toHaveAttribute(
      'href',
      '#obsah',
    );
  });
});

describe('obsah placeholderů', () => {
  it('Dashboard nezobrazuje chybějící data jako nulu', async () => {
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    await screen.findByText('Průměrná úspěšnost');
    expect(screen.getAllByText('Nedostatek dat')).toHaveLength(3);
    expect(screen.queryByText(/^0\s*%?$/)).not.toBeInTheDocument();
  });

  it('stránka Test bez pokusů nabídne katalog a nezobrazuje vymyšlený čas', async () => {
    renderAt('/test');
    expect(await screen.findByText('Žádný rozpracovaný pokus')).toBeInTheDocument();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  it('Výsledky bez pokusů nic nevyhodnocují', async () => {
    renderAt('/vysledky');
    expect(await screen.findByText('Zatím žádný odevzdaný pokus')).toBeInTheDocument();
    expect(screen.queryByText(/skóre|%/i)).not.toBeInTheDocument();
  });
});

describe('přepínání tématu', () => {
  it('výchozí je světlý režim', async () => {
    renderAt('/nastaveni');
    await screen.findByRole('heading', { level: 1, name: 'Nastavení' });
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('přepne na tmavý a systémový režim a volbu si pamatuje', async () => {
    const user = userEvent.setup();
    const { unmount } = renderAt('/nastaveni');
    await screen.findByRole('heading', { level: 1, name: 'Nastavení' });

    const [darkRadio] = screen.getAllByRole('radio', { name: 'Tmavý' });
    await user.click(darkRadio!);
    expect(document.documentElement).toHaveClass('dark');
    expect(localStorage.getItem('studijni-testy:theme')).toBe('dark');

    unmount();
    document.documentElement.classList.remove('dark');
    renderAt('/nastaveni');
    await screen.findByRole('heading', { level: 1, name: 'Nastavení' });
    expect(document.documentElement).toHaveClass('dark');

    const [lightRadio] = screen.getAllByRole('radio', { name: 'Světlý' });
    await user.click(lightRadio!);
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('režim „Systém“ následuje prefers-color-scheme', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('dark'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      localStorage.setItem('studijni-testy:theme', 'system');
      renderAt('/nastaveni');
      await screen.findByRole('heading', { level: 1, name: 'Nastavení' });
      expect(document.documentElement).toHaveClass('dark');
    } finally {
      window.matchMedia = original;
    }
  });
});
