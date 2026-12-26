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
} from './harness/app';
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

test('zahození a úplný reset hned po odchodu z pokusu počkají na pomalý zápis', async ({
  page,
  app,
}) => {
  // Dokončení zápisů jde zadržet a pustit: zámek pokusu se do té doby po odchodu neuvolní.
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
  const gate = (closed: boolean) =>
    page.evaluate(
      (value) => (window as unknown as { gate: (closed: boolean) => void }).gate(value),
      closed,
    );
  let lock = '';
  /** Odpoví a odejde dřív, než se odpověď dopíše. */
  const leave = async (route: string) => {
    await start(page, app, 'Spustit oddíl: Syntetický verbální oddíl');
    lock = attemptLockName(page.url().split('pokus/')[1]!);
    await gate(true);
    await option(page, 'A').click();
    await page.goto(app.url(route));
  };
  const elsewhere = page.getByText('v jiné záložce', { exact: false });
  /** Déle, než se čeká na cizí zámek: zámek opuštěného pokusu se drží a nic se nehlásí. */
  const stillWaiting = async () => {
    await page.waitForTimeout(1000);
    // Reset mezitím může držet i zámky jiných pokusů, proto se hledá podle jména.
    const held = await page.evaluate(async () =>
      (await navigator.locks.query()).held!.map((l) => l.name),
    );
    expect(held).toContain(lock);
    await expect(elsewhere).toHaveCount(0);
  };

  await leave('katalog/synthetic-e2e');
  const discard = page.getByRole('button', { name: 'Zahodit', exact: true });
  await discard.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Zahodit' }).click();
  await stillWaiting();
  await expect(discard).toHaveCount(1);
  await gate(false);
  await expect(discard).toHaveCount(0);
  await expect(elsewhere).toHaveCount(0);

  await leave('nastaveni');
  await page.getByRole('button', { name: 'Smazat všechna data…' }).click();
  await page.getByRole('button', { name: 'Smazat všechno' }).click();
  await stillWaiting();
  const deleted = page.getByText('Všechna data jsou smazaná.');
  await expect(deleted).toHaveCount(0);
  await gate(false);
  await expect(deleted).toBeVisible();
  await expect(elsewhere).toHaveCount(0);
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
