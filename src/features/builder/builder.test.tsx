import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { CatalogProvider } from '../../app/CatalogProvider';
import { ThemeProvider } from '../../app/ThemeProvider';
import { routes } from '../../app/router';
import { ServicesContext, type AppServices } from '../../app/services-context';
import { createContentStore } from '../../data/db/content';
import { createDraftStore } from '../../data/db/drafts';
import { createRepository } from '../../data/db/repository';
import { makeLocks, pngBytes } from '../../test/fixtures';

function setup() {
  const factory = new IDBFactory();
  const content = createContentStore({ factory });
  const services: AppServices = {
    repository: createRepository({ factory }),
    locks: makeLocks(),
    now: () => 1_700_000_000_000,
    content,
    drafts: createDraftStore({ factory }),
    loadKey: (item) => content.loadKey(item.id),
    download: () => {},
  };
  const open = (path: string) => {
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    const view = render(
      <ServicesContext.Provider value={services}>
        <ThemeProvider>
          <CatalogProvider>
            <RouterProvider router={router} />
          </CatalogProvider>
        </ThemeProvider>
      </ServicesContext.Provider>,
    );
    return { router, ...view };
  };
  return { services, open };
}

const png = (name: string, seed: number) =>
  new File([pngBytes(seed) as BlobPart], name, { type: 'image/png' });
const problems = () => screen.getByRole('list', { name: 'Co chybí' }).textContent;
const saveButton = () => screen.getByRole('button', { name: 'Uložit test' });
const user = userEvent.setup({ applyAccept: false });

async function startDraft(app: ReturnType<typeof setup>) {
  const view = app.open('/katalog');
  await user.click(await screen.findByRole('button', { name: 'Vytvořit test' }));
  await screen.findByRole('button', { name: 'Nahrát obrázky' });
  return view;
}

const upload = async (...files: File[]) => {
  await user.upload(screen.getByLabelText('Obrázky otázek'), files);
  await screen.findByRole('button', { name: 'Nahrát obrázky' });
};
const fill = async (label: string, value: string) => {
  const field = screen.getByRole('textbox', { name: label });
  await user.clear(field);
  await user.type(field, value);
};
const answer = (question: string, letter: string) =>
  user.click(
    within(screen.getByRole('group', { name: `Správná odpověď otázky ${question}` })).getByRole(
      'button',
      { name: letter },
    ),
  );

it('vytvoří test ze screenshotů se společným textem a dvojicí odpovědí', async () => {
  const app = setup();
  await startDraft(app);
  await upload(png('01.png', 1), png('otazka-02.png', 2), png('3.png', 3), png('text_2-3.png', 4));
  await screen.findByRole('heading', { name: 'Náhled otázek (3)' });
  expect(screen.getByText('Otázky 2–3')).toBeInTheDocument();
  expect(saveButton()).toBeDisabled();

  await fill('Název testu', 'Zkouška');
  await fill('Od otázky', '1');
  await fill('Do otázky', '3');
  await fill('Čas (min)', '12');
  await fill('Čísla otázek (nepovinné)', '3');
  expect(problems()).toContain('Chybí správné odpovědi u otázek: 1, 2, 3.');

  await user.type(screen.getByRole('textbox', { name: /Klíč jako text/ }), '1B 2D 3CG');
  await user.click(screen.getByRole('button', { name: 'Použít odpovědi' }));
  expect(screen.getByText('Doplněno odpovědí: 3.')).toBeInTheDocument();
  await answer('1', 'A'); // klikání přepíše odpověď z textu

  await user.click(saveButton());
  expect(await screen.findByRole('heading', { level: 1, name: 'Zkouška' })).toBeInTheDocument();
  const [stored] = await app.services.content.listTests();
  const test = JSON.parse(stored!.testJson);
  expect(test.sections[0].timeLimitSeconds).toBe(720);
  expect(test.sections[0].questions[1].sharedImages).toEqual(['questions/text-02-03.png']);
  expect(test.sections[0].questions[2].optionGroups).toHaveLength(2);
  expect((await app.services.content.loadKey(stored!.id)).answers).toEqual({
    'q-01': 'A',
    'q-02': 'D',
    'q-03': { g1: 'C', g2: 'G' },
  });
  expect(await app.services.drafts.list()).toEqual([]);
});

it('chybějící, duplicitní a nerozpoznaný soubor jde opravit ručně', async () => {
  const app = setup();
  await startDraft(app);
  await upload(png('1.png', 1), png('2.png', 2), png('2.jpg', 3), png('snimek.png', 4));
  await screen.findByRole('heading', { name: 'Nepřiřazené obrázky (1)' });
  expect(screen.getAllByText('Duplicitní číslo')).toHaveLength(2);
  expect(problems()).toContain('Duplicitní čísla otázek: 2.');
  expect(problems()).toContain('Nerozpoznané názvy (1)');

  // Druhý soubor s číslem 2 patří na místo 4; chybí pak 3, doplní ji nerozpoznaný.
  const second = screen.getByRole('listitem', { name: 'Otázka 2 (2.png)' });
  const number = within(second).getByRole('textbox', { name: 'Číslo' });
  await user.clear(number);
  await user.type(number, '4{Enter}');
  expect(problems()).toContain('Chybí otázky: 3.');
  expect(screen.getByRole('status')).toHaveTextContent('Chybí obrázky otázek: 3.');

  const lost = screen.getByRole('listitem', { name: 'snimek.png' });
  await user.selectOptions(within(lost).getByRole('combobox', { name: 'Druh' }), 'question');
  const again = screen.getByRole('listitem', { name: 'snimek.png' });
  await user.type(within(again).getByRole('textbox', { name: 'Číslo' }), '3{Enter}');
  await screen.findByRole('heading', { name: 'Náhled otázek (4)' });
  expect(problems()).not.toContain('Chybí otázky');

  // Posun vymění čísla a odpověď zůstane u svého obrázku.
  await answer('3', 'D');
  await user.click(screen.getByRole('button', { name: 'Posunout otázku 3 výš' }));
  const moved = screen.getByRole('listitem', { name: 'Otázka 2 (snimek.png)' });
  expect(within(moved).getByRole('button', { name: 'D' })).toHaveAttribute('aria-pressed', 'true');
});

it('rozepsaný test se ukládá a po novém otevření pokračuje; nejde spustit', async () => {
  const app = setup();
  const first = await startDraft(app);
  await upload(png('1.png', 1), new File(['<svg/>'], '2.png', { type: 'image/png' }));
  expect(await screen.findByText('„2.png“ není obrázek PNG, JPG ani WEBP.')).toBeInTheDocument();
  await fill('Název testu', 'Rozdělaný');
  await waitFor(() => expect(screen.getByText('Rozepsaný test je uložený.')).toBeInTheDocument());
  first.unmount();

  app.open('/katalog');
  const drafts = (await screen.findByRole('heading', { name: 'Rozepsané testy' })).closest(
    'section',
  )!;
  expect(screen.getByText('Katalog je zatím prázdný')).toBeInTheDocument();
  await user.click(within(drafts).getByRole('link', { name: 'Rozdělaný' }));
  expect(await screen.findByRole('textbox', { name: 'Název testu' })).toHaveValue('Rozdělaný');
  expect(screen.getByRole('heading', { name: 'Náhled otázek (1)' })).toBeInTheDocument();
});

it('plný disk: chyba je vidět a uložený koncept zůstane', async () => {
  const app = setup();
  await startDraft(app);
  await upload(png('1.png', 1));
  await screen.findByRole('heading', { name: 'Náhled otázek (1)' });
  await screen.findByText('Rozepsaný test je uložený.');
  const before = await app.services.drafts.list();

  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new DOMException('plný disk', 'QuotaExceededError');
  });
  await upload(png('2.png', 2));
  expect(await screen.findByText(/Obrázky se nepřidaly\..*došlo místo/)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Náhled otázek (1)' })).toBeInTheDocument();
  expect(await app.services.drafts.list()).toEqual(before);

  await fill('Název testu', 'X');
  expect(await screen.findByText(/Poslední změny nejsou uložené/)).toBeInTheDocument();
  put.mockRestore();
  await user.click(screen.getByRole('button', { name: 'Zkusit uložit znovu' }));
  await screen.findByText('Rozepsaný test je uložený.');
  expect((await app.services.drafts.list())[0]!.title).toBe('X');
});

it('smazání rozepsaného testu', async () => {
  const app = setup();
  const first = await startDraft(app);
  await upload(png('1.png', 1));
  await screen.findByRole('heading', { name: 'Náhled otázek (1)' });
  first.unmount();
  app.open('/katalog');
  await user.click(await screen.findByRole('button', { name: 'Smazat rozepsaný test Bez názvu' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Smazat' }));
  await waitFor(() => expect(screen.queryByText('Rozepsané testy')).not.toBeInTheDocument());
  expect(await app.services.drafts.list()).toEqual([]);
});

it('smazání rozepsaného testu počká na zápis; když selže, ohlásí to a nic nesmaže', async () => {
  const app = setup();
  const editor = await startDraft(app);
  let fail!: () => void;
  const closed = new Promise<boolean>((_, reject) => {
    fail = () => reject(new Error('Zápis do místního úložiště selhal.'));
  });
  closed.catch(() => {});
  const save = vi.spyOn(app.services.drafts, 'save').mockImplementationOnce(() => closed);
  await fill('Název testu', 'Rozdělaný');
  editor.unmount(); // odchod uloží rozepsaný stav; zápis teď visí
  await waitFor(() => expect(save).toHaveBeenCalled());

  app.open('/katalog');
  const remove = async () => {
    await user.click(await screen.findByRole('button', { name: /^Smazat rozepsaný test/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Smazat' }));
  };
  await remove();
  expect(
    await screen.findByText('Dokončuji ukládání…', {}, { timeout: 10_000 }),
  ).toBeInTheDocument();
  fail();
  expect(await screen.findByRole('alert')).toHaveTextContent('proto se nic nesmazalo');
  expect(await app.services.drafts.list()).toHaveLength(1);
  await remove();
  await waitFor(async () => expect(await app.services.drafts.list()).toHaveLength(0));
});
