import AxeBuilder from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';
import {
  completeFullTest,
  expect,
  finish,
  heading,
  option,
  released,
  saved,
  start,
  test,
} from './harness/app';
import { png, testFiles, zipOf } from './harness/content';

async function scan(page: Page, info: TestInfo, state: string) {
  await expect(page.locator('main h1').first()).toBeVisible();
  await expect(page.locator('main [role="status"] .animate-spin')).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const summary = violations.map(
    (v) =>
      `${state}: ${v.id} (${v.impact}) ${v.nodes
        .map((n) => `${n.target.join(' ')} — ${n.failureSummary}`)
        .slice(0, 3)
        .join(' | ')}`,
  );
  expect.soft(summary, `${state} (${info.project.name})`).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test(`axe: všechny stránky a stavy (${theme})`, async ({ page, context, app }, info) => {
    test.setTimeout(150_000);
    // Bez přechodů barev, jinak axe měří kontrast uprostřed animace.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await context.addInitScript((t) => localStorage.setItem('studijni-testy:theme', t), theme);
    const visit = async (route: string) => {
      await page.goto(app.url(route));
      await scan(page, info, `/${route}`);
    };
    await visit('katalog');
    await app.seed(page);
    for (const route of ['', 'katalog', 'test', 'procvicovani', 'vysledky', 'nastaveni'])
      await visit(route);
    await page.goto(app.url('katalog'));
    const zip = page.getByLabel('Soubor ZIP s testem');
    const file = { name: 't.zip', mimeType: 'application/zip' };
    await zip.setInputFiles({ ...file, buffer: Buffer.from('není zip') });
    await expect(page.getByRole('alert')).toBeVisible();
    await scan(page, info, 'chyba importu');
    await zip.setInputFiles({ ...file, buffer: zipOf(await testFiles()) });
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan(page, info, 'dialog nahrazení');
    await page.getByRole('button', { name: 'Přeskočit' }).click();
    await page.getByRole('button', { name: 'Vytvořit test' }).click();
    await expect(page.getByRole('button', { name: 'Nahrát obrázky' })).toBeVisible();
    await scan(page, info, 'prázdný koncept');
    await page.getByLabel('Obrázky otázek').setInputFiles(
      ['1.png', '2.png', '02.png', 'text_1-2.png', 'bez-cisla.png'].map((name, i) => ({
        name,
        mimeType: 'image/png',
        buffer: png(i),
      })),
    );
    await page.getByLabel('Čísla otázek (nepovinné)').fill('2');
    await page.getByRole('textbox', { name: /Klíč jako text/ }).fill('nesmysl');
    await page.getByRole('button', { name: 'Použít odpovědi' }).click();
    await expect(page.getByRole('img', { name: /Obrázek ze souboru/ })).toHaveCount(5);
    await scan(page, info, 'rozepsaný test');
    await page.getByRole('link', { name: 'Katalog', exact: true }).click();
    await page.getByRole('button', { name: /^Smazat rozepsaný test/ }).click();
    await scan(page, info, 'dialog smazání konceptu');
    await page.keyboard.press('Escape');
    await scan(page, info, 'katalog s konceptem');
    await page.goto(app.url('katalog/synthetic-e2e'));
    await page.getByRole('button', { name: 'Smazat test…' }).click();
    await scan(page, info, 'dialog smazání testu');
    await page.keyboard.press('Escape');
    await visit('katalog/synthetic-e2e');
    await visit('neni');
    await visit('pokus/neni');

    await page.goto(app.url('katalog/synthetic-e2e'));
    await page.getByRole('button', { name: 'Spustit celý test' }).click();
    await scan(page, info, 'dialog spuštění');
    await page.getByRole('button', { name: 'Spustit čas' }).click();
    await option(page, 'A').click();
    await page.getByRole('button', { name: '★ K návratu' }).click();
    await saved(page);
    await scan(page, info, 'řešení');
    const second = await context.newPage();
    await second.goto(page.url());
    await expect(second.getByText('Tento pokus je otevřený v jiné záložce')).toBeVisible();
    await scan(second, info, 'jiná záložka');
    await second.close();
    await page.getByRole('button', { name: 'Ukončit oddíl' }).click();
    await scan(page, info, 'dialog ukončení');
    await page.getByRole('dialog').getByRole('button', { name: 'Ukončit oddíl' }).click();
    await scan(page, info, 'pauza');
    await page.getByRole('button', { name: /^Spustit: / }).click();
    await finish(page, 'Odevzdat');
    await expect(page.locator('[data-score]')).toBeVisible();
    await scan(page, info, 'výsledek a rozbor');

    for (const route of ['', 'vysledky', 'procvicovani', 'nastaveni']) await visit(route);
    await page.goto(app.url('vysledky'));
    await page.getByRole('button', { name: /^Smazat pokus / }).click();
    await scan(page, info, 'dialog smazání');
    await app.publish(page, 2);
    await page.goto(app.url('vysledky'));
    await page.getByRole('link', { name: 'Rozbor' }).click();
    await expect(page.getByRole('heading', { name: 'Starší verze obsahu testu' })).toBeVisible();
    await scan(page, info, 'starší verze');
  });
}

/** Prvek s fokusem a to, jestli je na něm (nebo na jeho popisku) vidět obrys. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { name: 'body', visible: false, inDialog: false };
    const ring = (e: Element) => {
      const s = getComputedStyle(e);
      return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2;
    };
    const label = el.closest('label');
    return {
      name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 60),
      visible: ring(el) || (label !== null && ring(label)),
      inDialog: el.closest('dialog[open]') !== null,
    };
  });

/** Dojde tabulátorem na prvek; každá zastávka cestou musí mít viditelný fokus. */
async function tabTo(page: Page, name: RegExp) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const at = await focused(page);
    // Za posledním prvkem stránky jde fokus do lišty prohlížeče.
    if (at.name === 'body') continue;
    expect(at.visible, `není vidět fokus na „${at.name}“`).toBe(true);
    if (name.test(at.name)) return;
  }
  throw new Error(`Tabulátorem se nedá dojít na ${name}.`);
}

async function press(page: Page, name: RegExp, key = 'Enter') {
  await tabTo(page, name);
  await page.keyboard.press(key);
}

/** Dialog drží fokus: několik Tabů dopředu i zpět z něj neuteče. */
async function trapped(page: Page) {
  await expect(page.getByRole('dialog')).toBeVisible();
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    const at = await focused(page);
    if (at.name !== 'body') expect(at.inDialog, `fokus utekl na „${at.name}“`).toBe(true);
  }
}

/** Fokus i obrys v jednom čtení; Firefox je po zapnutí tlačítka může měnit ještě při překreslení. */
const expectFocus = async (page: Page, name: RegExp) => {
  await expect
    .poll(() => focused(page), { message: `fokus s obrysem na ${name}` })
    .toMatchObject({ name: expect.stringMatching(name), visible: true });
};

test('celý průchod jen klávesnicí', async ({ page, app }) => {
  await app.seed(page);
  await page.goto(app.url('katalog'));
  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
  await press(page, /^Přeskočit na obsah$/);
  await expect(page).toHaveURL(/#\/katalog$/);
  await press(page, /^SYNTETICKÝ test E2E/);
  await expect(page.getByRole('button', { name: 'Spustit celý test' })).toBeVisible();
  await press(page, /^Spustit celý test$/);
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Spustit celý test$/);
  await page.keyboard.press('Enter');
  await press(page, /^Spustit čas$/);
  await expect(heading(page, 1)).toBeVisible();

  await press(page, /^Možnost A$/, 'Space');
  await press(page, /^Další →$/);
  await expect(heading(page, 2)).toBeVisible();
  await page.keyboard.press('Enter');
  // Na poslední úloze se „Další“ vypne; fokus nesmí spadnout na stránku.
  await expect(heading(page, 3)).toBeVisible();
  await expectFocus(page, /Předchozí|Zrušit/);
  await page.keyboard.press('b');
  await expectFocus(page, /Předchozí|Zrušit/);
  await press(page, /^Zrušit odpověď$/);
  await expect(page.getByRole('button', { name: 'Úloha 3, bez odpovědi' })).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');

  await press(page, /^Ukončit oddíl$/);
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Ukončit oddíl$/);
  await page.keyboard.press('Enter');
  await press(page, /^Ukončit oddíl$/);
  await expect(page.getByRole('heading', { name: /^Připraveno:/ })).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');
  await press(page, /^Spustit: /);
  await expect(heading(page, 4)).toBeVisible();
  await press(page, /^Odevzdat$/);
  await press(page, /^Odevzdat$/);
  await expect(page.locator('[data-score]')).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');

  await press(page, /^Úloha 2,/);
  await press(page, /^Přiblížit$/);
  await press(page, /^Dokončené pokusy$/);
  // Historie se načítá z databáze; tabulátorem se na ni dá dojít až potom.
  await expect(page.getByRole('button', { name: /^Smazat pokus / }).first()).toBeVisible();
  await press(page, /^Smazat pokus /);
  await trapped(page);
  await press(page, /^Smazat$/);
  await expect(page.getByText('Zatím žádný odevzdaný pokus')).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');

  await press(page, /^Nastavení$/);
  await tabTo(page, /Světlý|^INPUT$/);
  await press(page, /^Smazat všechna data…$/);
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Smazat všechna data…$/);
});

test('tvorba testu jen klávesnicí: tlačítka a odpovědi', async ({ page, app }) => {
  await page.goto(app.url('katalog'));
  await expect(page.locator('main h1')).toBeVisible();
  await press(page, /^Vytvořit test$/);
  await expect(page.getByRole('button', { name: 'Nahrát obrázky' })).toBeVisible();
  await tabTo(page, /^Nahrát obrázky$/);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles([{ name: '1.png', mimeType: 'image/png', buffer: png(1) }]);
  await expect(page.getByRole('heading', { name: 'Náhled otázek (1)' })).toBeVisible();
  await press(page, /^B$/, 'Space');
  await expect(page.getByRole('button', { name: 'B', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('vypínač vzhledu jde ovládat šipkami', async ({ page, app }) => {
  await page.goto(app.url('nastaveni'));
  await expect(page.locator('main h1')).toBeVisible();
  await page.locator('main input[value="light"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect((await focused(page)).visible).toBe(true);
});

test('fokus po smazání v rozpracovaném výběru zůstane na stránce', async ({ page, app }) => {
  await app.seed(page);
  await completeFullTest(page, app);
  await start(page, app, 'Spustit oddíl: Syntetický verbální oddíl', 'synthetic-e2e-b');
  await page.goto(app.url('katalog/synthetic-e2e-b'));
  await released(page);
  const discard = page.getByRole('button', { name: /Zahodit/ }).first();
  await discard.focus();
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Zahodit/ })
    .press('Enter');
  await expect(discard).toHaveCount(0);
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');
});

test('na 390 px nic nepřetéká do strany a jde v něm test vytvořit i vyřešit', async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = async (state: string) => {
    await expect(page.locator('main h1').first()).toBeVisible();
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over, state).toBe(0);
  };
  await page.goto(app.url('katalog'));
  await fits('prázdný katalog');
  await page.getByRole('button', { name: 'Vytvořit test' }).click();
  await page.getByLabel('Obrázky otázek').setInputFiles([
    { name: '1.png', mimeType: 'image/png', buffer: png(1, 2400, 600) },
    { name: '2.png', mimeType: 'image/png', buffer: png(2) },
    {
      name: 'velmi-dlouhy-nazev-souboru-bez-cisla-ktery-se-musi-zalomit.png',
      mimeType: 'image/png',
      buffer: png(3),
    },
  ]);
  await expect(page.getByRole('img', { name: /Obrázek ze souboru/ })).toHaveCount(3);
  await page.getByLabel('Čísla otázek (nepovinné)').fill('2');
  await fits('rozepsaný test');
  await page.getByRole('button', { name: 'Odebrat obrázek' }).first().click();
  await page.getByLabel('Název testu').fill('Mobilní test');
  await page.getByLabel('Od otázky').fill('1');
  await page.getByLabel('Do otázky').fill('2');
  await page.getByLabel('Čas (min)').fill('5');
  await page.getByRole('textbox', { name: /Klíč jako text/ }).fill('1A 2BF');
  await page.getByRole('button', { name: 'Použít odpovědi' }).click();
  await page.getByRole('button', { name: 'Uložit test' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mobilní test' })).toBeVisible();
  await fits('detail nového testu');
  await page.getByRole('button', { name: 'Spustit celý test' }).click();
  await page.getByRole('button', { name: 'Spustit čas' }).click();
  await option(page, 'A').click();
  await fits('řešení nového testu');

  await app.seed(page);
  await completeFullTest(page, app);
  await fits('rozbor');
  for (const route of [
    '',
    'katalog',
    'katalog/synthetic-e2e',
    'test',
    'procvicovani',
    'vysledky',
    'nastaveni',
  ]) {
    await page.goto(app.url(route));
    await fits(route);
  }
  await start(page, app);
  await fits('řešení');
});

test('tlačítko vypnuté jen po dobu práce si fokus ponechá', async ({ page, app }) => {
  await app.seed(page);
  await completeFullTest(page, app);
  await page.goto(app.url('nastaveni'));
  const exportButton = page.getByRole('button', { name: 'Stáhnout zálohu' });
  const download = page.waitForEvent('download');
  await exportButton.focus();
  await page.keyboard.press('Enter');
  const file = await (await download).path();
  await expect(page.getByText(/^Záloha .* obsahuje/)).toBeVisible();
  await expectFocus(page, /^Stáhnout zálohu$/);

  await page.getByLabel('Obnovit ze zálohy').setInputFiles(file);
  const replace = page.getByRole('button', { name: 'Nahradit všechna data…' });
  await replace.focus();
  await page.keyboard.press('Enter');
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Nahradit všechna data…$/);

  await page.goto(app.url('katalog/synthetic-e2e'));
  const zip = page.getByRole('button', { name: 'Exportovat do ZIPu' });
  const exported = page.waitForEvent('download');
  await zip.focus();
  await page.keyboard.press('Enter');
  await exported;
  await expect(page.getByText(/^Stažen soubor/)).toBeVisible();
  await expectFocus(page, /^Exportovat do ZIPu$/);
});
