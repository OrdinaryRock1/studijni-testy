import { readFile } from 'node:fs/promises';
import {
  completeFullTest,
  expect,
  finish,
  heading,
  option,
  saved,
  start,
  test,
  type App,
} from './harness/app';
import type { Page } from '@playwright/test';
import { LEGACY_BACKUP_APP } from '../src/domain/backup';
import { attemptLockName } from '../src/services/locks';

test.beforeEach(async ({ page, app }) => app.seed(page));

test('chybné otázky a náhodný výběr', async ({ page, app }) => {
  await completeFullTest(page, app);
  await page.goto(app.url('procvicovani'));
  await expect(page.getByText('K dispozici 1 otázka.')).toBeVisible();
  await page.getByLabel('Přidat i nezodpovězené').check();
  await expect(page.getByText('K dispozici 4 otázky.')).toBeVisible();
  await page.getByLabel('Přidat i nezodpovězené').uncheck();
  await page.getByRole('button', { name: 'Procvičit chyby' }).click();
  await expect(page.getByText('SYNTETICKÝ test E2E · úloha 2')).toBeVisible();
  await expect(page.getByRole('img', { name: /Zadání úlohy 2/ })).toBeVisible();
  await option(page, 'A').click();
  await saved(page);
  await finish(page, 'Odevzdat');
  await expect(page.getByText('Procvičování se neboduje', { exact: false })).toBeVisible();
  // Po správné odpovědi otázka ze seznamu chyb zmizí.
  await page.goto(app.url('procvicovani'));
  await expect(page.getByText('Žádné otázky k opakování')).toBeVisible();

  await page.getByLabel('Počet otázek').last().fill('4');
  await page.getByRole('button', { name: 'Spustit výběr' }).click();
  await expect(heading(page, 1)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Úloha \d, bez odpovědi/ })).toHaveCount(4);
  await finish(page, 'Odevzdat');
  await expect(page.getByRole('button', { name: 'Všechny (4)' })).toBeVisible();
});

test('export, úplný reset a import obnoví pokusy', async ({ page, app }, info) => {
  await completeFullTest(page, app);
  await start(page, app, 'Spustit oddíl: Syntetický analytický oddíl', 'synthetic-e2e-b');
  await option(page, 'C').click();
  await saved(page);

  await page.goto(app.url('nastaveni'));
  await page.getByRole('radio', { name: 'Tmavý' }).first().check({ force: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Stáhnout zálohu' }).click();
  const file = info.outputPath('zaloha.json');
  await (await download).saveAs(file);
  const backup = JSON.parse(await readFile(file, 'utf8'));
  expect(backup.attempts).toHaveLength(2);
  expect(JSON.stringify(backup)).not.toContain('"correct":"');
  expect(backup.results[0].outcomes).toBeUndefined();

  await page.getByRole('button', { name: 'Smazat všechna data…' }).click();
  await page.getByRole('button', { name: 'Smazat všechno' }).click();
  await expect(page.getByText('Všechna data jsou smazaná.')).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.goto(app.url('vysledky'));
  await expect(page.getByText('Zatím žádný odevzdaný pokus')).toBeVisible();

  await page.goto(app.url('nastaveni'));
  await page.getByLabel('Obnovit ze zálohy').setInputFiles(file);
  await expect(page.getByRole('region', { name: 'Obsah zálohy' })).toContainText('Pokusů: 2');
  await page.getByRole('button', { name: 'Sloučit' }).click();
  await expect(page.getByText('Záloha je sloučená.')).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.goto(app.url('vysledky'));
  await expect(page.getByRole('link', { name: 'Rozbor' })).toHaveCount(1);
  await page.goto(app.url('test'));
  await page.getByRole('link', { name: /Pokračovat/ }).click();
  await expect(option(page, 'C')).toHaveAttribute('aria-pressed', 'true');
});

test.describe('pomalý zápis při odchodu z pokusu', () => {
  // Dokončení zápisů jde zadržet a pustit: zámek pokusu se do té doby po odchodu neuvolní.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      let waiting: Array<() => void> | null = null;
      Object.assign(window, {
        gate: (closed: boolean) => {
          const run = waiting ?? [];
          waiting = closed ? [] : null;
          if (!closed) run.forEach((finish) => finish());
        },
      });
      const done = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete')!;
      Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
        configurable: true,
        get: done.get,
        set(handler) {
          const held = (event: Event) => {
            const finish = () => handler.call(this, event);
            if (waiting) waiting.push(finish);
            else finish();
          };
          done.set!.call(this, this.mode === 'readwrite' && handler ? held : handler);
        },
      });
    });
  });

  const gate = (page: Page, closed: boolean) =>
    page.evaluate(
      (value) => (window as unknown as { gate: (closed: boolean) => void }).gate(value),
      closed,
    );
  const lockOf = (page: Page) => attemptLockName(page.url().split('pokus/')[1]!);
  const held = (page: Page) =>
    page.evaluate(async () => (await navigator.locks.query()).held!.map((l) => l.name));
  const elsewhere = (page: Page) => page.getByText('v jiné záložce', { exact: false });
  const notice = (page: Page) => page.getByText('Dokončuji ukládání…');
  const trigger = (page: Page) => page.getByRole('button', { name: 'Zahodit', exact: true });
  const confirm = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Zahodit' });

  /** Odpoví a odejde dřív, než se odpověď dopíše. Vrátí jméno zámku pokusu. */
  async function leave(page: Page, app: App, route: string) {
    await start(page, app, 'Spustit oddíl: Syntetický verbální oddíl');
    const lock = lockOf(page);
    await gate(page, true);
    await option(page, 'A').click();
    await page.goto(app.url(route));
    return lock;
  }

  test('zahození a úplný reset počkají, tlačítko je zablokované a drží fokus', async ({
    page,
    app,
  }) => {
    let lock = await leave(page, app, 'katalog/synthetic-e2e');
    await trigger(page).focus();
    await page.keyboard.press('Enter');
    await confirm(page).press('Enter');
    await expect(notice(page)).toHaveAttribute('role', 'status');
    await expect(trigger(page)).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Déle než čekání na cizí zámek i na navrácení fokusu vypnutému tlačítku.
    await page.waitForTimeout(2000);
    await expect(trigger(page)).toBeFocused();
    await expect(elsewhere(page)).toHaveCount(0);
    expect(await held(page)).toContain(lock);
    await gate(page, false);
    await expect(trigger(page)).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);

    lock = await leave(page, app, 'nastaveni');
    await page.getByRole('button', { name: 'Smazat všechna data…' }).click();
    await page.getByRole('button', { name: 'Smazat všechno' }).click();
    await expect(notice(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Smazat všechna data…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.waitForTimeout(1000);
    const deleted = page.getByText('Všechna data jsou smazaná.');
    await expect(deleted).toHaveCount(0);
    await expect(elsewhere(page)).toHaveCount(0);
    expect(await held(page)).toContain(lock);
    await gate(page, false);
    await expect(deleted).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
  });

  test('rychlý návrat do pokusu ukáže ukládání, ne jinou záložku', async ({ page, app }) => {
    await leave(page, app, 'test');
    await page.getByRole('link', { name: /Pokračovat/ }).click();
    await expect(notice(page)).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(elsewhere(page)).toHaveCount(0);
    await expect(option(page, 'A')).toHaveCount(0);
    await gate(page, false);
    await expect(option(page, 'A')).toHaveAttribute('aria-pressed', 'true');
    await expect(notice(page)).toHaveCount(0);
  });

  test('po odchodu odkazem se čeká na zápis času na otázku', async ({ page, app }) => {
    await start(page, app, 'Spustit oddíl: Syntetický verbální oddíl');
    const lock = lockOf(page);
    await option(page, 'A').click();
    await saved(page);
    await gate(page, true);
    await page
      .getByRole('navigation', { name: 'Hlavní navigace', exact: true })
      .getByRole('link', { name: 'Test', exact: true })
      .click();
    await trigger(page).click();
    // Bez toho by test nic neověřil: zámek opuštěného pokusu se opravdu ještě drží.
    expect(await held(page)).toContain(lock);
    await confirm(page).click();
    await expect(notice(page)).toBeVisible();
    await expect(elsewhere(page)).toHaveCount(0);
    await gate(page, false);
    await expect(trigger(page)).toHaveCount(0);
  });
});

test('záloha se starým označením aplikace jde obnovit', async ({ page, app }, info) => {
  await completeFullTest(page, app);
  await page.goto(app.url('nastaveni'));
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Stáhnout zálohu' }).click();
  const file = info.outputPath('nova.json');
  await (await download).saveAs(file);
  const backup = JSON.parse(await readFile(file, 'utf8'));
  await page.getByRole('button', { name: 'Smazat všechna data…' }).click();
  await page.getByRole('button', { name: 'Smazat všechno' }).click();
  await expect(page.getByText('Všechna data jsou smazaná.')).toBeVisible();
  await page.getByLabel('Obnovit ze zálohy').setInputFiles({
    name: 'stara.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...backup, app: LEGACY_BACKUP_APP })),
  });
  await page.getByRole('button', { name: 'Sloučit' }).click();
  await expect(page.getByText('Záloha je sloučená.')).toBeVisible();
  await page.goto(app.url('vysledky'));
  await expect(page.getByRole('link', { name: 'Rozbor' })).toHaveCount(1);
});

test('poškozený soubor zálohy nic nezmění', async ({ page, app }) => {
  await page.goto(app.url('nastaveni'));
  await page.getByLabel('Obnovit ze zálohy').setInputFiles({
    name: 'vadna.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"app":"studijni-testy"'),
  });
  await expect(page.getByRole('alert')).toContainText('Nic se nezměnilo.');
});

for (const theme of ['light', 'dark'] as const) {
  test(`nahrazený test: starší pokus ukáže uložený součet (${theme})`, async ({ page, app }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((t) => localStorage.setItem('studijni-testy:theme', t), theme);
    await completeFullTest(page, app);
    const result = page.url();
    await app.publish(page, 2);
    await page.goto(result);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Starší verze obsahu testu' })).toBeVisible();
    await expect(page.getByText('Uložený výsledek: správně 2', { exact: false })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Rozbor úloh' })).toHaveCount(0);
    await page.goto(app.url('vysledky'));
    await expect(page.getByRole('link', { name: 'Rozbor' })).toHaveCount(1);
  });
}
