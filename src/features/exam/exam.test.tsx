import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { CatalogProvider } from '../../app/CatalogProvider';
import { routes } from '../../app/router';
import { ServicesContext } from '../../app/services-context';
import { ThemeProvider } from '../../app/ThemeProvider';
import { createRepository, type Repository } from '../../data/db/repository';
import { createAttempt, emptyResponse } from '../../domain/attempt';
import type { CatalogItem } from '../../domain/catalogItem';
import type { TestDefinition } from '../../domain/testDefinition';
import type { AnswerKey } from '../../domain/answerKey';
import {
  makeLocks,
  makeScoredTest,
  makeTimedKey,
  makeTimedTest,
  stubContent,
  stubDrafts,
} from '../../test/fixtures';
import { attemptLockName, holdLock } from '../../services/locks';

const T0 = 1_700_000_000_000;
let clock: number;
let repository: Repository;
let locks: ReturnType<typeof makeLocks>;
const loadKey = vi.fn<() => Promise<AnswerKey>>();

beforeEach(() => {
  clock = T0;
  repository = createRepository({ factory: new IDBFactory() });
  locks = makeLocks();
  loadKey.mockReset().mockImplementation(async () => makeTimedKey());
  sessionStorage.clear();
  window.scrollTo = () => {};
});

const item = (patch: (t: TestDefinition) => void = () => {}): CatalogItem => {
  const test = makeTimedTest();
  patch(test);
  return {
    id: test.id,
    status: test.metadata.verified ? 'ready' : 'upcoming',
    test,
    diagnostics: [],
  };
};

function open(path: string, entry = item(), strict = false) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const load = async () => [entry];
  const services = {
    repository,
    locks,
    now: () => clock,
    loadKey,
    download: vi.fn(),
    content: stubContent(),
    drafts: stubDrafts(),
  };
  const app = (
    <ServicesContext.Provider value={services}>
      <ThemeProvider>
        <CatalogProvider load={load}>
          <RouterProvider router={router} />
        </CatalogProvider>
      </ThemeProvider>
    </ServicesContext.Provider>
  );
  return render(strict ? <StrictMode>{app}</StrictMode> : app);
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const wake = () => act(() => void window.dispatchEvent(new Event('focus')));
const seed = (mode: 'full_test' | 'untimed_practice' = 'full_test') =>
  repository.createAttempt(
    createAttempt(makeTimedTest(), {
      id: 'a1',
      mode,
      sectionId: mode === 'full_test' ? null : 'verbal',
      now: T0,
    }),
  );
const saved = () =>
  waitFor(() => expect(document.querySelector('[data-save]')).toHaveTextContent('Uloženo'));

it('celý test od spuštění po odevzdání; bez klíče se ukáže důvod a klíč se nenačítá', async () => {
  const user = userEvent.setup();
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  open('/katalog/synthetic-timed');
  await user.click(await screen.findByRole('button', { name: 'Spustit celý test' }));
  await user.click(button('Spustit čas'));
  expect(await screen.findByRole('timer')).toHaveTextContent('01:00');
  expect(await screen.findByRole('img', { name: /^Zadání úlohy 1,/ })).toHaveAttribute(
    'src',
    expect.stringMatching(/^blob:/),
  );
  await user.click(button('Možnost A'));
  await user.click(button('Další →'));
  // Úloha se dvěma skupinami: jen jedna odpověď = neúplná.
  const second = screen.getByRole('group', { name: '2. výběr (E–H)' });
  expect(within(second).getAllByRole('button')).toHaveLength(4);
  await user.click(within(second).getByRole('button', { name: 'Možnost F' }));
  await user.click(button('★ K návratu'));
  expect(button('Úloha 2 – F, neúplná odpověď, označená k návratu')).toHaveAttribute(
    'data-state',
    'partial',
  );
  await saved();

  await user.click(button('Ukončit oddíl'));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Zodpovězeno 1 z 3.');
  expect(dialog).toHaveTextContent('Nezodpovězené (1): 3');
  expect(dialog).toHaveTextContent('Neúplné (1): 2');
  expect(dialog).toHaveTextContent('Označené k návratu (1): 2');
  await user.click(within(dialog).getByRole('button', { name: 'Ukončit oddíl' }));

  // Pauza: druhý oddíl sám neběží.
  const next = await screen.findByRole('button', { name: 'Spustit: Syntetický analytický' });
  clock += 3_600_000;
  wake();
  expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  await user.click(next);
  expect(await screen.findByRole('timer')).toHaveTextContent('01:30');
  expect(screen.getByRole('heading', { name: 'Úloha 4' })).toBeInTheDocument();
  await user.click(button('Odevzdat'));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odevzdat' }));

  expect(await screen.findByText('Klíč odpovědí není k dispozici.')).toBeInTheDocument();
  expect(screen.getByText(/Zodpovězeno 1 z 5/)).toBeInTheDocument();
  expect(loadKey).not.toHaveBeenCalled();
  expect(screen.queryByRole('group', { name: 'Odpověď' })).not.toBeInTheDocument();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

it('klávesnice: písmeno vybere a zruší ve správné skupině, šipky přecházejí, M označí', async () => {
  await seed();
  open('/pokus/a1');
  await screen.findByRole('timer');
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(screen.getByRole('heading', { name: 'Úloha 2' })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'b' });
  fireEvent.keyDown(window, { key: 'G' });
  expect(button('Možnost B')).toHaveAttribute('aria-pressed', 'true');
  expect(button('Možnost G')).toHaveAttribute('aria-pressed', 'true');
  expect(button(/^Úloha 2/)).toHaveAttribute('data-state', 'answered');
  fireEvent.keyDown(window, { key: 'b' });
  expect(button('Možnost B')).toHaveAttribute('aria-pressed', 'false');
  fireEvent.keyDown(window, { key: 'm' });
  expect(button('★ K návratu')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
  expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(button('Zrušit odpověď'));
  expect(button(/^Úloha 2/)).toHaveAttribute('data-state', 'empty');
  await userEvent.click(button('Ukončit oddíl'));
  fireEvent.keyDown(window, { key: 'a' });
  expect(button(/^Úloha 2/)).toHaveAttribute('data-state', 'empty');
});

it('obnovení stránky vrátí odpovědi, čas i úlohu; po uspání se oddíl uzavře', async () => {
  await seed();
  const first = open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button(/^Úloha 3/));
  await userEvent.click(button('Možnost C'));
  await saved();
  first.unmount();
  clock += 20_000;
  open('/pokus/a1');
  expect(await screen.findByRole('timer')).toHaveTextContent('00:40');
  expect(screen.getByRole('heading', { name: 'Úloha 3' })).toBeInTheDocument();
  expect(button('Možnost C')).toHaveAttribute('aria-pressed', 'true');
  clock += 40_000;
  wake();
  expect(await screen.findByText(/čas vypršel/)).toBeInTheDocument();
  expect(button('Spustit: Syntetický analytický')).toBeInTheDocument();
});

it('selhání zápisu je vidět a jde opakovat', async () => {
  await seed();
  vi.spyOn(repository, 'saveResponse').mockRejectedValueOnce(new Error('Zápis selhal.'));
  open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost D'));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Odpovědi nejsou uložené');
  expect(document.querySelector('[data-save]')).toHaveTextContent('Neuloženo');
  expect(button('Možnost D')).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(button('Uložit znovu'));
  await saved();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('prošlý pokus je ve výsledcích, i když ho po vypršení nikdo neotevřel', async () => {
  await repository.createAttempt(
    createAttempt(makeTimedTest(), { id: 'a1', mode: 'section', sectionId: 'verbal', now: T0 }),
  );
  clock += 3_600_000;
  open('/vysledky');
  expect(await screen.findByRole('link', { name: 'Rozbor' })).toBeInTheDocument();
});

it('odchod s neuloženou odpovědí se zeptá; po uložení odejde bez ptaní', async () => {
  await seed();
  const save = vi.spyOn(repository, 'saveResponse').mockRejectedValue(new Error('Zápis selhal.'));
  open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost D'));
  await screen.findByRole('alert');
  const leave = () => userEvent.click(screen.getByRole('link', { name: 'Opustit obrazovku' }));
  await leave();
  const dialog = await screen.findByRole('dialog', { name: 'Odejít bez uložení?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Zůstat' }));
  expect(button('Možnost D')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  save.mockRestore();
  await userEvent.click(button('Uložit znovu'));
  await saved();
  await leave();
  expect(await screen.findByText('Rozpracované pokusy')).toBeInTheDocument();
  const loaded = await repository.loadAttempt('a1');
  expect([...loaded!.responses.values()][0]!.answers).toEqual({ g1: 'D' });
});

it('StrictMode (vývojový server): pokus se otevře, uloží a znovu načte', async () => {
  await seed();
  const first = open('/pokus/a1', item(), true);
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost C'));
  await saved();
  first.unmount();
  open('/pokus/a1', item(), true);
  await screen.findByRole('timer');
  expect(button('Možnost C')).toHaveAttribute('aria-pressed', 'true');
});

it('druhá záložka pokus neotevře, dokud ho drží první', async () => {
  await seed();
  const first = open('/pokus/a1');
  await screen.findByRole('timer');
  const second = open('/pokus/a1');
  const inSecond = within(second.container);
  expect(await inSecond.findByText(/otevřený v jiné záložce/)).toBeInTheDocument();
  expect(inSecond.queryByRole('button', { name: /^Možnost/ })).not.toBeInTheDocument();
  first.unmount();
  expect(await inSecond.findByRole('timer')).toBeInTheDocument();
});

it('přiblížení nemění odpověď a drží i po přechodu', async () => {
  await seed();
  open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost A'));
  await userEvent.click(button('Přiblížit'));
  expect(button(/^Přiblížení 150 %/)).toBeInTheDocument();
  expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(button('Další →'));
  await userEvent.click(button('← Předchozí'));
  expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'true');
});

it('nenačtený obrázek má viditelnou chybu', async () => {
  await seed();
  open('/pokus/a1');
  fireEvent.error(await screen.findByRole('img'));
  expect(screen.getByText('Obrázek úlohy se nepodařilo načíst')).toBeInTheDocument();
  await userEvent.click(button('Zkusit znovu'));
  expect(screen.getByRole('img')).toBeInTheDocument();
});

it('procvičování nemá časovač', async () => {
  await seed('untimed_practice');
  open('/pokus/a1');
  expect(await screen.findByText('Bez limitu')).toBeInTheDocument();
  clock += 1e10;
  wake();
  expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  expect(button('Možnost A')).toBeEnabled();
});

it('změněný test: pokus nejde řešit, odpovědi zůstanou a jde zahodit', async () => {
  await seed();
  open(
    '/pokus/a1',
    item((t) => (t.contentVersion = 'v2')),
  );
  expect(await screen.findByText('V pokusu nejde pokračovat')).toBeInTheDocument();
  await userEvent.click(button('Zahodit pokus'));
  expect(await screen.findByText('Pokus byl zahozen')).toBeInTheDocument();
});

it('pokus neověřeného testu nejde otevřít', async () => {
  await seed();
  open(
    '/pokus/a1',
    item((t) => (t.metadata.verified = false)),
  );
  expect(await screen.findByText('V pokusu nejde pokračovat')).toBeInTheDocument();
});

it('rozpracovaný pokus jde najít v seznamu a zahodit, jen když není otevřený jinde', async () => {
  await seed();
  const running = open('/pokus/a1');
  await screen.findByRole('timer');
  const list = open('/test');
  const inList = within(list.container);
  const discard = async () => {
    await userEvent.click(await inList.findByRole('button', { name: 'Zahodit' }));
    await userEvent.click(
      within(inList.getByRole('dialog')).getByRole('button', { name: 'Zahodit' }),
    );
  };
  await discard();
  expect(await inList.findByText(/otevřený v jiné záložce/)).toBeInTheDocument();
  running.unmount();
  await discard();
  expect(await inList.findByText('Žádný rozpracovaný pokus')).toBeInTheDocument();
});

describe('hned po odchodu z pokusu, dokud se ještě zapisuje', () => {
  /** Déle, než se čeká na zámek cizí záložky; jen před tvrzením, že se něco neobjevilo. */
  const longer = () => act(() => new Promise<void>((done) => setTimeout(done, 1000)));
  const slowly = { timeout: 10_000 };
  const notice = () => screen.findByText('Dokončuji ukládání…', {}, slowly);
  const noNotice = () => expect(screen.queryByText('Dokončuji ukládání…')).not.toBeInTheDocument();
  const noOtherTab = () => expect(screen.queryByText(/v jiné záložce/)).not.toBeInTheDocument();
  const status = async () => (await repository.loadAttempt('a1'))!.attempt.status;

  /** Zadrží zápisy, dokud je test nepustí (`pass`) nebo nenechá selhat (`fail`). */
  function gate() {
    let pass!: () => void;
    let fail!: () => void;
    const closed = new Promise<void>((resolve, reject) => {
      pass = resolve;
      fail = () => reject(new Error('Zápis do místního úložiště selhal.'));
    });
    closed.catch(() => {});
    return { closed, pass, fail };
  }

  /** Odpoví, zadrží zápis odpovědi a odejde z pokusu. */
  async function leaveWhileWriting() {
    await seed();
    const held = gate();
    const write = repository.saveResponse;
    const spy = vi.spyOn(repository, 'saveResponse').mockImplementationOnce(async (response) => {
      await held.closed;
      return write(response);
    });
    const running = open('/pokus/a1');
    await screen.findByRole('timer');
    await userEvent.click(button('Možnost A'));
    running.unmount();
    expect(spy).toHaveBeenCalled();
    return held;
  }

  async function discard() {
    await userEvent.click(await screen.findByRole('button', { name: 'Zahodit' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Zahodit' }),
    );
  }

  async function reset() {
    await userEvent.click(await screen.findByRole('button', { name: 'Smazat všechna data…' }));
    await userEvent.click(button('Smazat všechno'));
  }

  it('zahození: zablokované tlačítko a hláška, po dopsání se provede jednou', async () => {
    const held = await leaveWhileWriting();
    const abandon = vi.spyOn(repository, 'abandonAttempt');
    open('/test');
    await discard();
    const trigger = button('Zahodit');
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    expect(trigger).toBeEnabled(); // zůstává dostupné fokusu
    await userEvent.click(trigger);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await notice()).toHaveAttribute('role', 'status');
    await longer();
    noOtherTab();
    expect(await status()).toBe('in_progress');
    held.pass();
    expect(await screen.findByText('Žádný rozpracovaný pokus', {}, slowly)).toBeInTheDocument();
    expect(await status()).toBe('abandoned');
    expect(abandon).toHaveBeenCalledTimes(1);
  });

  it('smazání všech dat: zablokované tlačítko a hláška, po dopsání se provede', async () => {
    const held = await leaveWhileWriting();
    const wipe = vi.spyOn(repository, 'resetAll');
    open('/nastaveni');
    await reset();
    const trigger = button('Smazat všechna data…');
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(trigger);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await notice();
    await longer();
    noOtherTab();
    expect(wipe).not.toHaveBeenCalled();
    held.pass();
    expect(await screen.findByText('Všechna data jsou smazaná.', {}, slowly)).toBeInTheDocument();
    noNotice();
    expect(trigger).not.toHaveAttribute('aria-disabled');
    expect(wipe).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['zahození', '/test', discard],
    ['smazání všech dat', '/nastaveni', reset],
  ])('%s: když zápis selže, ohlásí chybu, nic nesmaže a podruhé projde', async (_, path, run) => {
    const held = await leaveWhileWriting();
    open(path);
    await run();
    await notice();
    held.fail();
    expect(
      await screen.findByText(/nepodařilo uložit, proto se nic nesmazalo/, {}, slowly),
    ).toBeInTheDocument();
    noNotice();
    noOtherTab();
    expect(await status()).toBe('in_progress');
    await run();
    await waitFor(async () => {
      const { attempts } = await repository.listAttempts();
      expect(attempts.filter((a) => a.status === 'in_progress')).toHaveLength(0);
    }, slowly);
  });

  it('selže jen zápis času: mazání proběhne', async () => {
    await seed();
    const held = gate();
    const spy = vi.spyOn(repository, 'addTimings').mockImplementation(async () => held.closed);
    const running = open('/pokus/a1');
    await screen.findByRole('timer');
    clock += 1000;
    wake();
    running.unmount();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    open('/test');
    await discard();
    await notice();
    held.fail();
    expect(await screen.findByText('Žádný rozpracovaný pokus', {}, slowly)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('návrat do pokusu ukáže ukládání, ne jinou záložku, a pak uloženou odpověď', async () => {
    const held = await leaveWhileWriting();
    open('/pokus/a1');
    expect(await notice()).toBeInTheDocument();
    await longer();
    noOtherTab();
    held.pass();
    await screen.findByRole('timer', {}, slowly);
    expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'true');
    noNotice();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('návrat do pokusu po nepovedeném zápisu pokus otevře a upozorní', async () => {
    const held = await leaveWhileWriting();
    open('/pokus/a1');
    await notice();
    held.fail();
    await screen.findByRole('timer', {}, slowly);
    expect(screen.getByRole('alert')).toHaveTextContent('nepodařilo uložit poslední změnu');
    expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'false');
    noOtherTab();
  });

  it('když po dopsání zámek drží jiná záložka, ohlásí ji', async () => {
    const held = await leaveWhileWriting();
    // Jiná záložka čeká ve frontě na tentýž zámek; má vlastní objekt, aby nebyla „naše“.
    const release = holdLock(
      { request: locks.request },
      attemptLockName('a1'),
      () => {},
      () => {},
    );
    open('/pokus/a1');
    await notice();
    noOtherTab();
    held.pass();
    expect(
      await screen.findByText('Tento pokus je otevřený v jiné záložce', {}, slowly),
    ).toBeInTheDocument();
    noNotice();
    release();
    expect(await screen.findByRole('timer', {}, slowly)).toBeInTheDocument();
  });
});

it('smazání všech dat neprojde, dokud je pokus otevřený jinde', async () => {
  await seed();
  const elsewhere = open('/pokus/a1');
  await screen.findByRole('timer');
  const settings = within(open('/nastaveni').container);
  await userEvent.click(await settings.findByRole('button', { name: 'Smazat všechna data…' }));
  await userEvent.click(settings.getByRole('button', { name: 'Smazat všechno' }));
  expect(await settings.findByText(/otevřený v jiné záložce/)).toBeInTheDocument();
  expect(screen.queryByText('Dokončuji ukládání…')).not.toBeInTheDocument();
  expect((await repository.listAttempts()).attempts).toHaveLength(1);
  elsewhere.unmount();
});

it('selhání žádosti o zámek nepřepíše hláška o jiné záložce', async () => {
  await seed();
  locks = { request: () => Promise.reject(new Error('zámky nejsou dostupné')) } as typeof locks;
  open('/pokus/a1');
  expect(await screen.findByText('Pokus se nepodařilo otevřít')).toBeInTheDocument();
  // Déle, než se čeká na zámek cizí záložky.
  await act(() => new Promise<void>((done) => setTimeout(done, 1000)));
  expect(screen.getByText('Pokus se nepodařilo otevřít')).toBeInTheDocument();
  expect(screen.queryByText(/v jiné záložce/)).not.toBeInTheDocument();
});

it('„Zkusit znovu“ po selhání zámku ho získá znovu a bez něj pokus neotevře', async () => {
  await seed();
  const real = locks;
  let broken = true;
  locks = {
    request: ((...args: Parameters<LockManager['request']>) =>
      broken
        ? Promise.reject(new Error('zámky nejsou dostupné'))
        : real.request(...args)) as LockManager['request'],
  };
  const noAnswering = () =>
    expect(screen.queryByRole('button', { name: /^Možnost/ })).not.toBeInTheDocument();
  const retry = async () =>
    userEvent.click(await screen.findByRole('button', { name: 'Zkusit znovu' }));
  open('/pokus/a1');
  await retry();
  // Zámek pořád nejde získat.
  expect(await screen.findByText('Pokus se nepodařilo otevřít')).toBeInTheDocument();
  noAnswering();

  // Zámky už fungují, ale pokus mezitím drží jiná záložka.
  const release = holdLock(
    { request: real.request },
    attemptLockName('a1'),
    () => {},
    () => {},
  );
  broken = false;
  await retry();
  expect(
    await screen.findByText('Tento pokus je otevřený v jiné záložce', {}, { timeout: 10_000 }),
  ).toBeInTheDocument();
  noAnswering();

  release();
  await screen.findByRole('timer', {}, { timeout: 10_000 });
  await userEvent.click(button('Možnost A'));
  await saved();
});

it('bez Web Locks zůstává „Zkusit znovu“ jako dřív: pokus se otevře', async () => {
  await seed();
  locks = null as unknown as typeof locks;
  open('/pokus/a1');
  await userEvent.click(await screen.findByRole('button', { name: 'Zkusit znovu' }));
  expect(await screen.findByRole('timer')).toBeInTheDocument();
});

it('bez Web Locks jde pokus zahodit a jinou záložku nehlásí', async () => {
  await seed();
  locks = null as unknown as typeof locks;
  open('/test');
  await userEvent.click(await screen.findByRole('button', { name: 'Zahodit' }));
  await userEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Zahodit' }),
  );
  expect(await screen.findByText('Žádný rozpracovaný pokus')).toBeInTheDocument();
  expect(screen.queryByText(/v jiné záložce/)).not.toBeInTheDocument();
});

describe('vyhodnocení', () => {
  const scored = () => item((t) => Object.assign(t, makeScoredTest()));
  /** Odevzdaný celý pokus: 1 správně, 2 neúplná a označená, 3 špatně, zbytek prázdný. */
  async function submitted(id = 'a1') {
    await repository.createAttempt(
      createAttempt(makeTimedTest(), { id, mode: 'full_test', now: T0 }),
    );
    for (const [questionId, answers, markedForReview] of [
      ['tq-1', { g1: 'A' }, false],
      ['tq-2', { g2: 'G' }, true],
      ['tq-3', { g1: 'A' }, false],
    ] as const)
      await repository.saveResponse({
        ...emptyResponse(id, 'verbal', questionId),
        answers,
        markedForReview,
      });
    await repository.closeSection(id, 'verbal', T0 + 1, []);
    await repository.startNextSection(id, T0 + 2);
    await repository.closeSection(id, 'analytic', T0 + 3, []);
  }
  const cells = (name: string) =>
    within(screen.getByRole('row', { name: new RegExp(`^${name}`) }))
      .getAllByRole('cell')
      .map((c) => c.textContent);

  it('klíč se nenačte v testu ani v pauze, jen jednou po odevzdání celého pokusu', async () => {
    open('/katalog/synthetic-timed', scored());
    expect(await screen.findByText(/podle neoficiálního zdroje/)).toBeInTheDocument();
    await userEvent.click(button('Spustit celý test'));
    await userEvent.click(button('Spustit čas'));
    await screen.findByRole('timer');
    await userEvent.click(button('Možnost A'));
    await saved();
    await userEvent.click(button('Ukončit oddíl'));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Ukončit oddíl' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Spustit: Syntetický analytický' }),
    );
    await screen.findByRole('timer');
    await userEvent.click(button('Odevzdat'));
    expect(loadKey).not.toHaveBeenCalled();
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Odevzdat' }),
    );
    expect(await screen.findByRole('heading', { name: 'Výsledek' })).toBeInTheDocument();
    expect(loadKey).toHaveBeenCalledTimes(1);
    expect(cells('Správné')).toEqual(['1', '1', '0']);
  });

  it('počty, procenta a hrubé skóre celkem i po oddílech; výsledek se uloží s verzemi', async () => {
    await submitted();
    open('/pokus/a1', scored());
    await screen.findByRole('heading', { name: 'Výsledek' });
    expect(cells('Hrubé skóre')).toEqual(['0,67', '0,67', '0']);
    expect(cells('Podíl správných').map((x) => x!.replace(/\s/g, ''))).toEqual([
      '20%',
      '33,3%',
      '0%',
    ]);
    expect(cells('Špatné')).toEqual(['1', '1', '0']);
    expect(cells('Nezodpovězené')).toEqual(['2', '0', '2']);
    expect(cells('Neúplné')).toEqual(['1', '1', '0']);
    expect(screen.getByText(/podle neoficiálního zdroje/)).toBeInTheDocument();
    expect(screen.queryByText(/percentil|přijetí/i)).not.toBeInTheDocument();
    expect(await repository.loadResult('a1')).toMatchObject({
      keyVersion: 'k1',
      scoringVersion: 'synteticke-1',
      total: { correct: 1, wrong: 1, unanswered: 2, incomplete: 1, thirds: 2 },
    });
  });

  it('rozbor: filtry, skupiny, stav slovem; nic nejde změnit', async () => {
    await submitted();
    const before = await repository.loadAttempt('a1');
    open('/pokus/a1', scored());
    await userEvent.click(await screen.findByRole('button', { name: /^Špatné \(1\)/ }));
    expect(screen.getByRole('heading', { name: 'Úloha 3' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Odpověď' })).toHaveTextContent(
      'Moje odpověďA ✗ špatněSprávná odpověďC',
    );
    expect(await screen.findByRole('img', { name: /^Zadání úlohy 3,/ })).toHaveAttribute(
      'src',
      expect.stringMatching(/^blob:/),
    );
    await userEvent.click(button('K návratu (1)'));
    expect(screen.getByRole('group', { name: '1. výběr (A–D)' })).toHaveTextContent(
      'nevyplněnoSprávná odpověďB',
    );
    expect(screen.getByRole('group', { name: '2. výběr (E–H)' })).toHaveTextContent(
      'G ✓ správněSprávná odpověďG',
    );
    expect(button('Úloha 2, neúplné, označená k návratu')).toBeInTheDocument();
    await userEvent.click(button('Nezodpovězené a neúplné (3)'));
    await userEvent.click(button('Další →'));
    expect(screen.getByRole('heading', { name: 'Úloha 4' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'b' });
    fireEvent.keyDown(window, { key: 'm' });
    expect(screen.queryByRole('button', { name: /^Možnost/ })).not.toBeInTheDocument();
    expect(await repository.loadAttempt('a1')).toEqual(before);
  });

  it('dodatečné vyhodnocení: nejdřív bez klíče, po jeho doplnění výsledek a stejné odpovědi', async () => {
    await submitted();
    const before = await repository.loadAttempt('a1');
    const first = open('/pokus/a1');
    expect(await screen.findByText('Klíč odpovědí není k dispozici.')).toBeInTheDocument();
    expect(await repository.loadResult('a1')).toBeNull();
    first.unmount();
    open('/pokus/a1', scored());
    expect(await screen.findByRole('heading', { name: 'Výsledek' })).toBeInTheDocument();
    expect(await repository.loadAttempt('a1')).toEqual(before);
  });

  it.each([
    [
      'neověřený klíč',
      { answerKey: { file: 'answer-key.json', status: 'unverified' } },
      /není ověřený/,
    ],
    ['jiná verze obsahu', { contentVersion: 'v2' }, /změnil/],
    ['chybí bodování', { scoring: null }, /Bodování není definováno/],
  ] as Array<[string, Partial<TestDefinition>, RegExp]>)(
    '%s: důvod místo výsledku, klíč se nestáhne',
    async (_name, patch, reason) => {
      await submitted();
      open(
        '/pokus/a1',
        item((t) => Object.assign(t, makeScoredTest(patch))),
      );
      expect(await screen.findByText(reason)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Výsledek' })).not.toBeInTheDocument();
      expect(loadKey).not.toHaveBeenCalled();
    },
  );

  it('běží-li jiný pokus téhož testu, klíč se nenačte ani u staršího odevzdaného', async () => {
    await submitted();
    await repository.createAttempt(
      createAttempt(makeTimedTest(), { id: 'a2', mode: 'full_test', now: T0 + 10 }),
    );
    open('/pokus/a1', scored());
    expect(await screen.findByRole('link', { name: 'Otevřít rozpracovaný pokus' })).toHaveAttribute(
      'href',
      '/pokus/a2',
    );
    expect(loadKey).not.toHaveBeenCalled();
  });

  it('nestažený klíč i neuložený výsledek jsou vidět a jdou opakovat', async () => {
    await submitted();
    loadKey.mockRejectedValueOnce(new Error('Síť.'));
    vi.spyOn(repository, 'saveResult').mockRejectedValueOnce(new Error('Plné úložiště.'));
    open('/pokus/a1', scored());
    expect(await screen.findByText('Klíč odpovědí se nepodařilo načíst')).toBeInTheDocument();
    await userEvent.click(button('Zkusit znovu'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Výsledek se nepodařilo uložit');
    await userEvent.click(button('Uložit znovu'));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(await screen.findByRole('heading', { name: 'Výsledek' })).toBeInTheDocument();
    expect(await repository.loadResult('a1')).not.toBeNull();
  });

  it('dvojí odevzdání a dvojí vyhodnocení (StrictMode) nechají první výsledek', async () => {
    await submitted();
    const again = await repository.closeSection('a1', 'analytic', T0 + 999, []);
    expect(again.finishedAt).toBe(T0 + 3);
    clock = T0 + 5;
    const first = open('/pokus/a1', scored(), true);
    await screen.findByRole('heading', { name: 'Výsledek' });
    const result = await repository.loadResult('a1');
    first.unmount();
    clock = T0 + 5000;
    open('/pokus/a1', scored());
    await screen.findByRole('heading', { name: 'Výsledek' });
    expect(await repository.loadResult('a1')).toEqual(result);
  });

  it('výsledek nejde uložit k rozpracovanému pokusu', async () => {
    await submitted();
    open('/pokus/a1', scored());
    await screen.findByRole('heading', { name: 'Výsledek' });
    const result = (await repository.loadResult('a1'))!;
    await repository.createAttempt(
      createAttempt(makeTimedTest(), { id: 'a2', mode: 'full_test', now: T0 }),
    );
    await expect(repository.saveResult({ ...result, attemptId: 'a2' })).rejects.toThrow(
      /odevzdanému/,
    );
    const recomputed = await repository.saveResult({ ...result, keyVersion: 'k2' });
    expect(await repository.loadResult('a1')).toEqual(recomputed);
  });

  it('opakování oddílu založí nový pokus a původní nechá být', async () => {
    await submitted();
    const before = await repository.loadAttempt('a1');
    open('/pokus/a1', scored());
    await userEvent.click(
      await screen.findByRole('button', { name: 'Opakovat oddíl: Syntetický analytický' }),
    );
    await userEvent.click(button('Spustit čas'));
    expect(await screen.findByRole('timer')).toHaveTextContent('01:30');
    expect(screen.getByRole('heading', { name: 'Úloha 4' })).toBeInTheDocument();
    expect((await repository.listAttempts()).attempts).toHaveLength(2);
    expect(await repository.loadAttempt('a1')).toEqual(before);
  });
});
