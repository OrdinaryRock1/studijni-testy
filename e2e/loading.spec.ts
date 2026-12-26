import { verifyDist } from '../tools/verify-dist';
import { BASE, completeFullTest, expect, option, start, test } from './harness/app';
import { DIST } from './harness/build';

test('sestavený web neobsahuje žádné testy', async () => {
  expect(await verifyDist(DIST)).toEqual([]);
});

test('běží v podadresáři, nic neposílá a nic nestahuje odjinud', async ({ page, app }) => {
  const outside: string[] = [];
  const sent: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol === 'blob:' || url.protocol === 'data:') return;
    if (url.hostname !== 'localhost' || !url.pathname.startsWith(BASE)) outside.push(request.url());
    if (request.method() !== 'GET') sent.push(request.url());
  });
  await page.goto(app.url('katalog'));
  await expect(page.getByText('Katalog je zatím prázdný')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Vytvořit test' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nahrát ZIP' })).toBeVisible();
  await expect(page.getByRole('contentinfo')).toContainText('jen v tomto prohlížeči');
  await expect(page.getByRole('contentinfo')).toContainText('jen materiály, které smíte používat');

  await app.seed(page);
  await start(page, app);
  await option(page, 'A').click();
  await expect
    .poll(() => page.locator('main img').evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  expect(outside).toEqual([]);
  expect(sent).toEqual([]);
  // Obsah testu přichází z prohlížeče, ne ze serveru.
  expect(app.requests.filter((p) => /\.(json|zip)$|questions\//.test(p))).toEqual([]);
});

test('grafy se stahují jen na přehledu a mají i textovou podobu', async ({ page, app }) => {
  await app.seed(page);
  await completeFullTest(page, app);
  const chart = () => app.requests.some((p) => /TrendChart/.test(p));
  expect(chart()).toBe(false);
  await page.goto(app.url(''));
  await expect(page.locator('.recharts-surface')).toHaveCount(2);
  expect(chart()).toBe(true);
  const text = page.getByRole('list', { name: /Vývoj výsledků v textu/ });
  await expect(text).toContainText('1,67 b.');
});
