import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { readZip } from '../src/data/zip/zip';
import { expect, finish, next, option, saved, test } from './harness/app';
import { png, testFiles, zipOf } from './harness/content';

const image = (name: string, seed: number) => ({ name, mimeType: 'image/png', buffer: png(seed) });
const problems = (page: Page) => page.getByRole('list', { name: 'Co chybí' });
const card = (page: Page, name: string) => page.getByRole('listitem', { name, exact: true });

test('ze screenshotů přes export, smazání a nahrání až po celý pokus', async ({
  page,
  app,
}, info) => {
  await page.goto(app.url('katalog'));
  await page.getByRole('button', { name: 'Vytvořit test' }).click();
  await page
    .getByLabel('Obrázky otázek')
    .setInputFiles([
      image('01.png', 1),
      image('2.png', 2),
      image('02.png', 3),
      image('text_2-3.png', 4),
    ]);

  // Duplicitní a chybějící číslo brání uložení, dokud se neopraví.
  await page.getByLabel('Od otázky').fill('1');
  await page.getByLabel('Do otázky').fill('3');
  await expect(problems(page)).toContainText('Duplicitní čísla otázek: 2.');
  await expect(problems(page)).toContainText('Chybí otázky: 3.');
  await expect(page.getByRole('button', { name: 'Uložit test' })).toBeDisabled();
  const wrong = card(page, 'Otázka 2 (2.png)').getByLabel('Číslo');
  await wrong.fill('3');
  await wrong.press('Enter');
  await expect(problems(page)).not.toContainText('Duplicitní');
  await expect(problems(page)).not.toContainText('Chybí otázky');

  await page.getByLabel('Název testu').fill('Smyšlená zkouška');
  await page.getByLabel('Čas (min)').fill('10');
  await page.getByLabel('Čísla otázek (nepovinné)').fill('3');
  await expect(page.getByText('Rozepsaný test je uložený.')).toBeVisible();

  // Obnovení stránky: koncept zůstal a bez klíče nejde uložit.
  await page.reload();
  await expect(page.getByLabel('Název testu')).toHaveValue('Smyšlená zkouška');
  await expect(problems(page)).toContainText('Chybí správné odpovědi u otázek: 1, 2, 3.');
  await page.getByRole('textbox', { name: /Klíč jako text/ }).fill('1A 2B 3AE');
  await page.getByRole('button', { name: 'Použít odpovědi' }).click();
  await page.getByRole('button', { name: 'Uložit test' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Smyšlená zkouška' })).toBeVisible();
  const detail = page.url();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportovat do ZIPu' }).click();
  const path = info.outputPath('export.zip');
  await (await download).saveAs(path);
  const zip = await readFile(path);
  const read = readZip(zip);
  expect(read.ok && [...read.files.keys()].sort()).toEqual([
    'answer-key.json',
    'questions/q-01.png',
    'questions/q-02.png',
    'questions/q-03.png',
    'questions/text-02-03.png',
    'test.json',
  ]);

  await page.getByRole('button', { name: 'Smazat test…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Smazat', exact: true }).click();
  await expect(page.getByText('Katalog je zatím prázdný')).toBeVisible();
  await app.upload(page, zip);

  await page.goto(detail);
  await page.getByRole('button', { name: 'Spustit celý test' }).click();
  await page.getByRole('button', { name: 'Spustit čas' }).click();
  await option(page, 'A').click();
  await next(page).click();
  // Společné zadání je nad otázkou.
  await expect(page.getByRole('img', { name: /^Společné zadání/ })).toBeVisible();
  await option(page, 'B').click();
  await next(page).click();
  await option(page, 'A').click();
  await option(page, 'E').click();
  await saved(page);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Úloha 3', exact: true })).toBeVisible();
  await expect(option(page, 'E')).toHaveAttribute('aria-pressed', 'true');
  await finish(page, 'Odevzdat');
  await expect(page.locator('[data-score]')).toContainText('3');
  await expect(page.getByRole('button', { name: 'Úloha 3, správně' })).toBeVisible();

  // Smazaný test: výsledek zůstane, rozbor se vrátí po opětovném nahrání.
  const result = page.url();
  await page.goto(detail);
  await page.getByRole('button', { name: 'Smazat test…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Smazat', exact: true }).click();
  // Po smazání aplikace sama přejde do katalogu; dřívější odchod by tím přebila.
  await expect(page.getByText('Katalog je zatím prázdný')).toBeVisible();
  await page.goto(result);
  await expect(page.getByRole('heading', { name: 'Test už v prohlížeči není' })).toBeVisible();
  await app.upload(page, zip);
  await page.goto(result);
  await expect(page.locator('[data-score]')).toContainText('3');
});

test('vadný ZIP se odmítne a nic neuloží', async ({ page, app }) => {
  const choose = async (buffer: Buffer) => {
    await page
      .getByLabel('Soubor ZIP s testem')
      .setInputFiles({ name: 't.zip', mimeType: 'application/zip', buffer });
  };
  await page.goto(app.url('katalog'));
  const alert = page.getByRole('alert');

  await choose(Buffer.from('tohle není zip'));
  await expect(alert).toContainText('nic se neuložilo');
  await expect(alert).toContainText('není ZIP');

  const html = await testFiles();
  html.set('index.html', Buffer.from('<script></script>'));
  await choose(zipOf(html));
  await expect(alert).toContainText('HTML, SVG nebo skript');

  const missing = await testFiles();
  missing.delete('questions/q-2.png');
  await choose(zipOf(missing));
  await expect(alert).toContainText('Chybí obrázek questions/q-2.png.');

  const path = await testFiles();
  path.set('../mimo.png', png(1));
  await choose(zipOf(path));
  await expect(alert).toContainText('nebezpečnou cestu');

  await page.reload();
  await expect(page.getByText('Katalog je zatím prázdný')).toBeVisible();
});
