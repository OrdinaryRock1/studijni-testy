/** Hromadné nahrání ZIPů. Všechny testy jsou smyšlené a vznikají za běhu. */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { QUOTA_MESSAGE } from '../src/data/db/database';
import { RUNNING_ATTEMPT_NOTE } from '../src/services/zipImport';
import { expect, option, saved, start, test } from './harness/app';
import { MAIN, SECOND, testFiles, TITLE, zipOf } from './harness/content';

interface Upload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

const file = (name: string, buffer: Buffer): Upload => ({
  name,
  mimeType: 'application/zip',
  buffer,
});

/** `a.zip` nese test s ID `a`. */
const valid = async (id: string, name = `${id}.zip`, title = `Smyšlený test ${id}`, seed = 0) =>
  file(name, zipOf(await testFiles(id, title, seed)));

const missingImage = async (name: string) => {
  const files = await testFiles('vadny', 'Vadný test');
  files.delete('questions/q-2.png');
  return file(name, zipOf(files));
};

const choose = (page: Page, files: Upload[]) =>
  page.getByLabel('Soubor ZIP s testem').setInputFiles(files);
const rows = (page: Page) => page.getByRole('list', { name: 'Soubory ZIP' }).locator(':scope > li');
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const totals = (page: Page, text: string) =>
  expect(page.getByRole('status').filter({ hasText: 'Nahráno' })).toHaveText(text);
const cards = (page: Page) => page.getByRole('region', { name: /^Testy/ }).locator('h3');
const dialog = (page: Page) => page.getByRole('dialog');
const forAll = (page: Page) =>
  dialog(page).getByRole('checkbox', { name: 'Použít volbu pro všechny další shody' });
const focusedText = (page: Page) =>
  page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');

/** Čtení souborů s názvem `pomaly…` počká na `release`, takže jde zastihnout průběh. */
async function holdSlowFiles(page: Page) {
  await page.addInitScript(() => {
    const waiting: Array<() => void> = [];
    (window as never as { release: () => void }).release = () =>
      waiting.splice(0).forEach((done) => done());
    const read = Blob.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function (this: File) {
      if (this.name.startsWith('pomaly')) await new Promise<void>((done) => waiting.push(done));
      return read.call(this);
    };
  });
  return () => page.evaluate(() => (window as never as { release: () => void }).release());
}

test('víc ZIPů najednou: platné se uloží, vadné nic neuloží', async ({ page, app }) => {
  await page.goto(app.url('katalog'));
  await choose(page, [
    await valid('a'),
    await missingImage('b.zip'),
    file('c.zip', Buffer.from('tohle není zip')),
    await valid('d'),
  ]);

  await totals(page, 'Nahráno: 2 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 2');
  await expect(row(page, 'a.zip')).toContainText('nahráno');
  await expect(row(page, 'b.zip')).toContainText('chyba');
  await expect(row(page, 'b.zip')).toContainText('Chybí obrázek questions/q-2.png.');
  await expect(row(page, 'c.zip')).toContainText('není ZIP');
  await expect(row(page, 'd.zip')).toContainText('nahráno');
  await expect(cards(page)).toHaveText(['Smyšlený test a', 'Smyšlený test d']);
  expect(app.keyReads()).toBe(0);

  await page.getByRole('button', { name: 'Zavřít souhrn' }).click();
  await expect(rows(page)).toHaveCount(0);
  await page.reload();
  await expect(cards(page)).toHaveCount(2);
});

test('jeden ZIP: krátká zpráva, která po odchodu z katalogu zmizí', async ({ page, app }) => {
  await page.goto(app.url('katalog'));
  await choose(page, [await valid('a')]);
  await expect(page.getByText(/je uložený\./)).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Otevřít test' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Smyšlený test a' })).toBeVisible();
  await page.getByRole('link', { name: 'Katalog', exact: true }).first().click();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText(/je uložený\./)).toHaveCount(0);
});

test('zpráva o uložení přijde až ve chvíli, kdy jde nahrát další ZIP', async ({ page, app }) => {
  // Pomalé čtení seznamu testů: mezi uložením testu a koncem nahrávání (obnovení katalogu) je
  // znatelná mezera.
  await page.addInitScript(() => {
    const done = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete')!;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      configurable: true,
      get: done.get,
      set(handler) {
        const slow = this.mode === 'readonly' && [...this.objectStoreNames].join() === 'tests';
        done.set!.call(
          this,
          slow && handler
            ? (event: Event) => setTimeout(() => handler.call(this, event), 2000)
            : handler,
        );
      },
    });
  });
  await page.goto(app.url('katalog'));
  await choose(page, [await valid('a')]);
  await expect(page.getByText(/je uložený\./)).toBeVisible({ timeout: 15_000 });
  expect(await page.getByRole('button', { name: 'Nahrát ZIP' }).isEnabled()).toBe(true);
  await expect(page.getByText('Ověřuji a ukládám ZIP…')).toHaveCount(0);
  await choose(page, [await valid('b')]);
  await expect(cards(page)).toHaveCount(2, { timeout: 15_000 });
});

test('shody: nahradit nebo přeskočit, i pro všechny a uvnitř jednoho výběru', async ({
  page,
  app,
}) => {
  await page.goto(app.url('katalog'));
  await choose(page, [await valid('a'), await valid('b')]);
  await totals(page, 'Nahráno: 2 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 0');

  await choose(page, [
    await valid('a', 'a.zip', 'Nové a'),
    await valid('b', 'b.zip', 'Nové b'),
    await valid('e', 'e1.zip', 'První e'),
    await valid('e', 'e2.zip', 'Druhé e'),
  ]);
  await expect(dialog(page)).toContainText('a.zip');
  await dialog(page).getByRole('button', { name: 'Nahradit' }).click();
  await expect(dialog(page)).toContainText('b.zip');
  await expect(forAll(page)).not.toBeChecked();
  await dialog(page).getByRole('button', { name: 'Přeskočit' }).click();
  await expect(dialog(page)).toContainText('nahrál ho soubor e1.zip z tohoto výběru');
  await dialog(page).getByRole('button', { name: 'Přeskočit' }).click();
  await totals(page, 'Nahráno: 1 · Nahrazeno: 1 · Přeskočeno: 2 · Chyba: 0');
  await expect(row(page, 'e2.zip')).toContainText('Stejné ID má soubor e1.zip z tohoto výběru.');
  await expect(cards(page)).toHaveText(['Nové a', 'První e', 'Smyšlený test b']);

  await choose(page, [await valid('a'), await valid('b'), await valid('e')]);
  await forAll(page).check();
  await dialog(page).getByRole('button', { name: 'Nahradit' }).click();
  await totals(page, 'Nahráno: 0 · Nahrazeno: 3 · Přeskočeno: 0 · Chyba: 0');
  await expect(dialog(page)).toHaveCount(0);
  await expect(cards(page)).toHaveText(['Smyšlený test a', 'Smyšlený test b', 'Smyšlený test e']);
});

test('test s rozpracovaným pokusem se nenahradí', async ({ page, app }) => {
  await app.seed(page);
  await start(page, app);
  await option(page, 'A').click();
  await saved(page);
  const attempt = page.url();

  await page.goto(app.url('katalog'));
  // Jediný soubor: bez dialogu, jen vysvětlení.
  await choose(page, [await valid(MAIN, 'jeden.zip', 'Změněný', 40)]);
  await expect(page.getByRole('status').filter({ hasText: 'beze změny' })).toContainText(
    RUNNING_ATTEMPT_NOTE,
  );
  await expect(dialog(page)).toHaveCount(0);

  await choose(page, [
    await valid(MAIN, 'prvni.zip', 'Změněný', 40),
    await valid(SECOND, 'druhy.zip', 'Nový druhý'),
  ]);
  await dialog(page).getByRole('button', { name: 'Nahradit' }).click();
  await totals(page, 'Nahráno: 0 · Nahrazeno: 1 · Přeskočeno: 1 · Chyba: 0');
  await expect(row(page, 'prvni.zip')).toContainText(RUNNING_ATTEMPT_NOTE);
  await expect(cards(page)).toHaveText(['Nový druhý', TITLE]);

  await page.goto(attempt);
  await expect(option(page, 'A')).toHaveAttribute('aria-pressed', 'true');
});

test('průběh, odchod z katalogu a zrušení zbývajících', async ({ page, app }) => {
  const release = await holdSlowFiles(page);
  await page.goto(app.url('katalog'));
  await choose(page, [await valid('a'), await valid('b', 'pomaly-b.zip'), await valid('z')]);

  const progress = page.getByRole('status').filter({ hasText: 'Nahrávám' });
  // Podle názvu: a, pomaly-b, z.
  await expect(progress).toHaveText('Nahrávám 2 z 3');
  await expect(row(page, 'a.zip')).toContainText('nahráno');
  await expect(row(page, 'pomaly-b.zip')).toContainText('nahrává se');
  await expect(row(page, 'z.zip')).toContainText('čeká');
  await expect(page.getByRole('button', { name: 'Nahrát ZIP' })).toBeDisabled();

  await page.getByRole('link', { name: 'Nastavení', exact: true }).first().click();
  await page.getByRole('link', { name: 'Katalog', exact: true }).first().click();
  await expect(progress).toHaveText('Nahrávám 2 z 3');

  await page.getByRole('button', { name: 'Zrušit zbývající' }).click();
  await release();
  await totals(page, 'Nahráno: 1 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 0 · Nenahráno: 2');
  await expect(page.getByText('Zbývající soubory jste zrušili.')).toBeVisible();
  await expect(cards(page)).toHaveText(['Smyšlený test a']);
});

test('plné úložiště zastaví nahrávání a vypíše nenahrané', async ({ page, app }) => {
  // Funguje v obou prohlížečích: zápis obrázků testu „b“ skončí stejnou chybou jako plný disk.
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
      if (this.name === 'images' && (args[0] as { testId: string }).testId === 'b')
        throw new DOMException('plný disk', 'QuotaExceededError');
      return original.apply(this, args);
    };
  });
  await page.goto(app.url('katalog'));
  await choose(page, [await valid('a'), await valid('b'), await valid('c')]);

  await totals(page, 'Nahráno: 1 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 1 · Nenahráno: 1');
  await expect(page.getByRole('alert')).toContainText('Nenahrálo se: b.zip, c.zip.');
  await expect(row(page, 'b.zip')).toContainText(QUOTA_MESSAGE);
  await expect(cards(page)).toHaveText(['Smyšlený test a']);
});

test('skutečná kvóta prohlížeče (jen Edge)', async ({ page, context, app, browserName }) => {
  test.skip(browserName !== 'chromium', 'Kvótu umí omezit jen DevTools protokol.');
  const cdp = await context.newCDPSession(page);
  // Musí být nastavené dřív, než stránka poprvé otevře databázi.
  await cdp.send('Storage.overrideQuotaForOrigin', {
    origin: new URL(app.url()).origin,
    quotaSize: 6 * 1024 * 1024,
  });
  await page.goto(app.url('katalog'));
  const big = file('b.zip', zipOf(await testFiles('b', 'Velký', 0, 1, 1_700_000)));
  await choose(page, [await valid('a'), big, await valid('c')]);

  await totals(page, 'Nahráno: 1 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 1 · Nenahráno: 1');
  await expect(row(page, 'b.zip')).toContainText(QUOTA_MESSAGE);
  await expect(page.getByRole('alert')).toContainText('Nenahrálo se: b.zip, c.zip.');
  await expect(cards(page)).toHaveText(['Smyšlený test a']);
  await page.reload();
  await expect(cards(page)).toHaveText(['Smyšlený test a']);
});

test('přetažení myší', async ({ page, app }) => {
  await page.goto(app.url('katalog'));
  await expect(page.getByRole('button', { name: 'Nahrát ZIP' })).toBeVisible();
  const files = [await valid('a'), await valid('b')];
  const data = await page.evaluateHandle(
    (list) => {
      const transfer = new DataTransfer();
      for (const { name, base64 } of list) {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        transfer.items.add(new File([bytes], name, { type: 'application/zip' }));
      }
      return transfer;
    },
    files.map((f) => ({ name: f.name, base64: f.buffer.toString('base64') })),
  );
  const target = page.getByRole('heading', { level: 1, name: 'Katalog testů' });
  await target.dispatchEvent('dragenter', { dataTransfer: data });
  await target.dispatchEvent('dragover', { dataTransfer: data });
  await expect(page.getByText('Pusťte ZIPy sem.')).toBeVisible();
  await target.dispatchEvent('drop', { dataTransfer: data });

  await expect(page.getByText('Pusťte ZIPy sem.')).toHaveCount(0);
  await totals(page, 'Nahráno: 2 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 0');
  // Puštěný soubor prohlížeč neotevřel místo aplikace.
  await expect(page).toHaveURL(/#\/katalog$/);
});

test('celé nahrávání jde klávesnicí', async ({ page, app }) => {
  const release = await holdSlowFiles(page);
  await page.goto(app.url('katalog'));
  const upload = page.getByRole('button', { name: 'Nahrát ZIP' });
  const pick = async (files: Upload[]) => {
    await upload.focus();
    const chooser = page.waitForEvent('filechooser');
    await page.keyboard.press('Enter');
    await (await chooser).setFiles(files);
  };

  await pick([await valid('a'), await valid('b')]);
  await totals(page, 'Nahráno: 2 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 0');
  await expect(page.getByRole('heading', { name: 'Souhrn nahrávání' })).toBeFocused();

  // Dialog: zaškrtnout „pro všechny“ a nahradit.
  await pick([await valid('a'), await valid('b')]);
  await expect(forAll(page)).toBeFocused();
  await page.keyboard.press('Space');
  for (let i = 0; i < 5 && (await focusedText(page)) !== 'Nahradit'; i++)
    await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await totals(page, 'Nahráno: 0 · Nahrazeno: 2 · Přeskočeno: 0 · Chyba: 0');

  // Escape přeskočí jen jeden soubor.
  await pick([await valid('a'), await valid('b')]);
  await expect(dialog(page)).toContainText('a.zip');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toContainText('b.zip');
  await page.keyboard.press('Escape');
  await totals(page, 'Nahráno: 0 · Nahrazeno: 0 · Přeskočeno: 2 · Chyba: 0');

  // Během nahrávání je fokus na zrušení; druhý Enter souhrn nezavře.
  await pick([await valid('c', 'pomaly-c.zip'), await valid('d', 'z.zip')]);
  await expect(page.getByRole('button', { name: 'Zrušit zbývající' })).toBeFocused();
  await page.keyboard.press('Enter');
  await release();
  await expect(page.getByRole('heading', { name: 'Souhrn nahrávání' })).toBeFocused();
  await page.keyboard.press('Enter');
  await totals(page, 'Nahráno: 0 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 0 · Nenahráno: 2');
});

test('šířka mobilu: dlouhé názvy, dialog ani souhrn nepřetékají', async ({ page, app }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await holdSlowFiles(page);
  const fits = () =>
    expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
  const long = 'velmi_dlouhy_nazev_souboru_bez_mezer_'.repeat(4);
  await page.goto(app.url('katalog'));
  await choose(page, [await valid('a', `pomaly-${long}.zip`), await missingImage(`${long}.zip`)]);
  await expect(page.getByRole('button', { name: 'Zrušit zbývající' })).toBeVisible();
  await fits();
  await release();
  await totals(page, 'Nahráno: 1 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 1');
  await fits();

  await choose(page, [await valid('a', `${long}1.zip`), await valid('a', `${long}2.zip`)]);
  await expect(dialog(page)).toBeVisible();
  await fits();
  for (const button of await dialog(page).getByRole('button').all())
    await expect(button).toBeInViewport({ ratio: 1 });
  await forAll(page).check();
  await dialog(page).getByRole('button', { name: 'Přeskočit' }).click();
  await totals(page, 'Nahráno: 0 · Nahrazeno: 0 · Přeskočeno: 2 · Chyba: 0');
  await fits();
});

for (const theme of ['light', 'dark'] as const) {
  test(`axe: průběh, dialog a souhrn (${theme})`, async ({ page, context, app }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await context.addInitScript((t) => localStorage.setItem('studijni-testy:theme', t), theme);
    const release = await holdSlowFiles(page);
    const scan = async (state: string) => {
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map((v) => `${state}: ${v.id} ${v.nodes.map((n) => n.target.join(' '))}`),
      ).toEqual([]);
    };
    await page.goto(app.url('katalog'));
    await choose(page, [await valid('a'), await valid('b', 'pomaly-b.zip')]);
    await expect(row(page, 'a.zip')).toContainText('nahráno');
    await scan('průběh');
    await release();
    await totals(page, 'Nahráno: 2 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 0');

    await choose(page, [await valid('a'), await missingImage('c.zip'), await valid('b')]);
    await expect(forAll(page)).toBeVisible();
    await scan('dialog shody');
    await dialog(page).getByRole('button', { name: 'Zrušit zbývající' }).click();
    await totals(page, 'Nahráno: 0 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 0 · Nenahráno: 3');
    await scan('souhrn');
    await choose(page, [await missingImage('c.zip'), file('d.zip', Buffer.from('x'))]);
    await totals(page, 'Nahráno: 0 · Nahrazeno: 0 · Přeskočeno: 0 · Chyba: 2');
    await scan('souhrn s chybami');
  });
}
