/** Společné fixtury: web v podadresáři na náhodném portu a nový profil prohlížeče od Playwrightu. */
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { serve } from '../../tools/server/staticServer';
import { DIST } from './build';
import { LIMIT_SECONDS, MAIN, SECOND, TITLE, testFiles, zipOf, type Edition } from './content';

export { expect, LIMIT_SECONDS, MAIN, SECOND, TITLE };

export const BASE = '/studijni-testy/';

export interface App {
  url: (hash?: string) => string;
  /** Cesty všech požadavků na server. */
  requests: string[];
  /** Kolikrát libovolná stránka četla klíč z databáze. */
  keyReads: () => number;
  /** Nahraje ZIP v katalogu; `replace` potvrdí nahrazení. */
  upload: (page: Page, zip: Buffer, replace?: boolean) => Promise<void>;
  /** Nahraje oba syntetické testy. */
  seed: (page: Page) => Promise<void>;
  publish: (page: Page, edition: Edition) => Promise<void>;
}

const KEY_READ = 'e2e:key-read';

/** Hlásí každé čtení ze storu `keys`. */
export const watchKeys = (context: BrowserContext) =>
  context.addInitScript((marker) => {
    for (const name of ['get', 'getAll', 'openCursor'] as const) {
      const original = IDBObjectStore.prototype[name] as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype[name] = function (this: IDBObjectStore, ...args: unknown[]) {
        if (this.name === 'keys') console.debug(marker);
        return original.apply(this, args);
      } as never;
    }
  }, KEY_READ);

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

export const test = base.extend<{ app: App }>({
  app: async ({ context }, use) => {
    const requests: string[] = [];
    const port = await freePort();
    if (port === 5173) throw new Error('Port 5173 patří uživateli.');
    // Mimo podadresář nic není: adresa, která by ho obešla, skončí chybou.
    const server = await serve(port, {
      root: resolve('e2e/neexistuje'),
      mounts: { [BASE]: DIST },
      onRequest: (path) => requests.push(path),
    });
    let reads = 0;
    context.on('console', (message) => {
      if (message.text() === KEY_READ) reads++;
    });
    await watchKeys(context);
    const url = (hash = '') => `http://localhost:${port}${BASE}#/${hash}`;

    const upload: App['upload'] = async (page, zip, replace = false) => {
      await page.goto(url('katalog'));
      await page.getByLabel('Soubor ZIP s testem').setInputFiles({
        name: 'test.zip',
        mimeType: 'application/zip',
        buffer: zip,
      });
      if (replace) await page.getByRole('dialog').getByRole('button', { name: 'Nahradit' }).click();
      await expect(page.getByText(/je uložený\./)).toBeVisible();
    };

    await use({
      url,
      requests,
      keyReads: () => reads,
      upload,
      seed: async (page) => {
        await upload(page, zipOf(await testFiles()));
        await upload(page, zipOf(await testFiles(SECOND, 'SYNTETICKÝ druhý test E2E', 40)));
        // Další `goto` tak stránku opravdu načte (změna jen části za „#“ by ji nenačetla a
        // skripty přidané mezitím by se nespustily).
        await page.goto('about:blank');
      },
      publish: async (page, edition) =>
        upload(page, zipOf(await testFiles(MAIN, TITLE, 0, edition)), true),
    });
    await server.close();
  },
});

export const heading = (page: Page, number: number) =>
  page.getByRole('heading', { name: `Úloha ${number}`, exact: true });

export const option = (page: Page, label: string) =>
  page.getByRole('button', { name: `Možnost ${label}`, exact: true });

export const next = (page: Page) => page.getByRole('button', { name: 'Další →' });

export const saved = (page: Page) => expect(page.locator('[data-save="saved"]')).toBeVisible();

/**
 * Po odchodu z pokusu se jeho zámek uvolní až po dopsání. Zahození ani smazání dat do té doby
 * neprojde („otevřený v jiné záložce“), takže na pomalém stroji je potřeba počkat.
 */
export const released = (page: Page) =>
  expect
    .poll(() => page.evaluate(async () => (await navigator.locks.query()).held?.length))
    .toBe(0);

/** Spustí pokus z detailu testu a potvrdí dialog. */
export async function start(page: Page, app: App, name = 'Spustit celý test', testId = MAIN) {
  await page.goto(app.url(`katalog/${testId}`));
  await page.getByRole('button', { name, exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Spustit čas|Začít/ })
    .click();
  await expect(page).toHaveURL(/pokus\//);
}

/** Potvrdí ukončení oddílu nebo odevzdání. */
export async function finish(page: Page, button: 'Ukončit oddíl' | 'Odevzdat') {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: button, exact: true }).click();
}

/** Celý test: v 1. oddíle správně, špatně a neúplně; ve 2. oddíle jedna správně. */
export async function completeFullTest(page: Page, app: App) {
  await start(page, app);
  await option(page, 'A').click();
  await next(page).click();
  await option(page, 'B').click();
  await next(page).click();
  await option(page, 'A').click();
  await saved(page);
  await finish(page, 'Ukončit oddíl');
  await page.getByRole('button', { name: /^Spustit: / }).click();
  await option(page, 'A').click();
  await saved(page);
  await finish(page, 'Odevzdat');
  await expect(page.locator('[data-score]')).toBeVisible();
}
