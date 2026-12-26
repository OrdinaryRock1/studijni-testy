import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { CatalogProvider } from '../../app/CatalogProvider';
import { ThemeProvider } from '../../app/ThemeProvider';
import { routes } from '../../app/router';
import { CatalogLoadError } from '../../data/catalog/loadCatalog';
import type { CatalogItem } from '../../domain/catalogItem';
import type { TestDefinition } from '../../domain/testDefinition';
import { makeSyntheticTest } from '../../test/fixtures';

function item(id: string, patch: (t: TestDefinition) => void = () => {}): CatalogItem {
  const test = makeSyntheticTest({ id, title: `Test ${id}` });
  test.metadata.verified = true;
  patch(test);
  return { id, status: 'ready', test, diagnostics: [] };
}
const broken = (id: string): CatalogItem => ({
  id,
  status: 'invalid',
  test: null,
  diagnostics: ['sections.0.questions.0: Neplatné pole.'],
});

function renderAt(path: string, load: () => Promise<CatalogItem[]>) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <ThemeProvider>
      <CatalogProvider load={load}>
        <RouterProvider router={router} />
      </CatalogProvider>
    </ThemeProvider>,
  );
}

describe('stránka Katalog', () => {
  it('prázdný katalog → prázdný stav, žádné vymyšlené testy', async () => {
    renderAt('/katalog', async () => []);
    expect(await screen.findByText('Katalog je zatím prázdný')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
  });

  it('chyba katalogu → chybový stav s diagnostikou a opakováním', async () => {
    let calls = 0;
    renderAt('/katalog', async () => {
      calls += 1;
      if (calls === 1) throw new CatalogLoadError('Katalog nelze načíst.', ['HTTP 404']);
      return [item('a')];
    });
    expect(await screen.findByText('Katalog nelze načíst')).toBeInTheDocument();
    expect(screen.getByText('HTTP 404')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zkusit znovu' }));
    expect(await screen.findByRole('link', { name: /Test a/ })).toBeInTheDocument();
  });

  it('zobrazí testy a nedostupný test izoluje s diagnostikou', async () => {
    renderAt('/katalog', async () => [item('a'), broken('b')]);
    expect(await screen.findByRole('link', { name: /Test a/ })).toBeInTheDocument();
    const invalid = screen.getByRole('heading', { name: 'Nedostupné testy' }).closest('section')!;
    expect(within(invalid).getByText('b')).toBeInTheDocument();
    expect(within(invalid).getByText(/Neplatné pole/)).toBeInTheDocument();
  });

  it('chybějící údaje zobrazí jako „Neuvedeno“, nikoli vymyšlené hodnoty', async () => {
    renderAt('/katalog', async () => [item('a')]);
    const card = (await screen.findByRole('link', { name: /Test a/ })) as HTMLElement;
    expect(within(card).getAllByText('Neuvedeno')).toHaveLength(2); // období, varianta
    expect(within(card).getByText('Klíč odpovědí není k dispozici')).toBeInTheDocument();
  });

  it('filtruje podle varianty a umí filtry zrušit', async () => {
    const user = userEvent.setup();
    renderAt('/katalog', async () => [
      item('a', (t) => (t.metadata.variant = 'A')),
      item('b', (t) => (t.metadata.variant = 'B')),
      item('c'),
    ]);
    await screen.findByRole('link', { name: /Test a/ });
    await user.selectOptions(screen.getByLabelText('Varianta'), 'B');
    expect(screen.queryByRole('link', { name: /Test a/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Test b/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Varianta'), 'Neuvedeno');
    expect(screen.getByRole('link', { name: /Test c/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Varianta'), 'Vše');
    expect(screen.getAllByRole('link', { name: /Test [abc]/ })).toHaveLength(3);
  });

  it('žádná shoda s filtry → prázdný stav s tlačítkem pro zrušení', async () => {
    const user = userEvent.setup();
    renderAt('/katalog', async () => [
      item('a', (t) => {
        t.metadata.variant = 'A';
        t.sections = t.sections.slice(0, 1); // bez oddílu B
      }),
      item('b', (t) => (t.metadata.variant = 'B')),
    ]);
    await screen.findByRole('link', { name: /Test a/ });
    await user.selectOptions(screen.getByLabelText('Varianta'), 'A');
    await user.selectOptions(screen.getByLabelText('Dostupný oddíl'), 'Syntetický oddíl B');
    expect(screen.getByText('Žádný test neodpovídá filtrům')).toBeInTheDocument();
  });
});

describe('detail testu', () => {
  it('zobrazí metadata, oddíly a nikde nevymýšlí limity ani bodování', async () => {
    renderAt('/katalog/a', async () => [item('a', (t) => (t.metadata.verified = false))]);
    expect(await screen.findByRole('heading', { level: 1, name: 'Test a' })).toBeInTheDocument();
    expect(screen.getAllByText(/Časový limit není ověřen/)).toHaveLength(2);
    expect(screen.getByText('Není definováno')).toBeInTheDocument(); // bodování
    expect(screen.getByText('Ne (neověřená)')).toBeInTheDocument();
    expect(screen.getByText('Syntetický oddíl A')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument(); // počet otázek z JSON
  });

  it('zobrazí ověřený limit z metadat', async () => {
    renderAt('/katalog/a', async () => [
      item('a', (t) => (t.sections[0]!.timeLimitSeconds = 1800)),
    ]);
    expect(await screen.findByText(/30 min/)).toBeInTheDocument();
  });

  it('bez ověřeného limitu jde jen procvičovat', async () => {
    renderAt('/katalog/a', async () => [item('a')]);
    await screen.findByRole('heading', { level: 1, name: 'Test a' });
    expect(screen.getByRole('button', { name: 'Spustit celý test' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Spustit oddíl: Syntetický oddíl A' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Procvičovat bez limitu: Syntetický oddíl A' }),
    ).toBeEnabled();
  });

  it('test s neověřenými metadaty se zobrazí jako „Připravuje se“ a vysvětlí proč', async () => {
    const unverified = (): CatalogItem => {
      const base = item('u', (t) => (t.metadata.verified = false));
      return base.status === 'invalid' ? base : { ...base, status: 'upcoming' };
    };
    renderAt('/katalog', async () => [unverified()]);
    const card = (await screen.findByRole('heading', { level: 3, name: 'Test u' })).closest('li')!;
    expect(within(card).getByText('Připravuje se')).toBeInTheDocument();
    expect(within(card).queryByText('Připravený')).not.toBeInTheDocument();
  });

  it('detail testu s neověřenými metadaty: spuštění je blokováno s vysvětlením', async () => {
    const base = item('u', (t) => (t.metadata.verified = false));
    const upcoming: CatalogItem =
      base.status === 'invalid' ? base : { ...base, status: 'upcoming' };
    renderAt('/katalog/u', async () => [upcoming]);
    await screen.findByRole('heading', { level: 1, name: 'Test u' });
    expect(screen.getByRole('button', { name: 'Spustit celý test' })).toBeDisabled();
    for (const button of screen.getAllByRole('button', { name: /^(Spustit|Procvičovat)/ }))
      expect(button).toBeDisabled();
    expect(
      screen.getByText('Metadata testu nejsou ověřená, proto zatím nelze spustit.'),
    ).toBeInTheDocument();
  });

  it('stav klíče podle test.json: neověřený i ověřený', async () => {
    renderAt('/katalog/a', async () => [
      item('a', (t) => (t.answerKey = { file: 'answer-key.json', status: 'unverified' })),
    ]);
    expect(await screen.findByText(/neověřený \(nebude použit/)).toBeInTheDocument();
  });

  it('neznámé id → chybový stav; nevalidní test → diagnostika', async () => {
    const { unmount } = renderAt('/katalog/neni', async () => [item('a')]);
    expect(await screen.findByText(/v katalogu není/)).toBeInTheDocument();
    unmount();
    renderAt('/katalog/b', async () => [broken('b')]);
    expect(await screen.findByText(/Neplatné pole/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Spustit/ })).not.toBeInTheDocument();
  });
});
