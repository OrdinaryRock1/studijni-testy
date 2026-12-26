import {
  completeFullTest,
  expect,
  finish,
  heading,
  LIMIT_SECONDS,
  next,
  option,
  saved,
  start,
  test,
} from './harness/app';
import { testFiles, zipOf } from './harness/content';

test.beforeEach(async ({ page, app }) => app.seed(page));

test('celý test s oběma oddíly: klíč se čte až po odevzdání', async ({ page, context, app }) => {
  await start(page, app);
  await option(page, 'A').click();
  await page.getByRole('button', { name: '★ K návratu' }).click();
  await next(page).click();
  await option(page, 'B').click();
  await next(page).click();
  // Dvě skupiny možností: jen jedna vybraná = neúplná.
  await option(page, 'A').click();
  await expect(page.getByRole('button', { name: 'Úloha 3 A –, neúplná odpověď' })).toBeVisible();
  await saved(page);

  // Jiné stránky v druhé záložce během pokusu.
  const other = await context.newPage();
  for (const route of ['', 'vysledky', 'procvicovani', 'katalog/synthetic-e2e']) {
    await other.goto(app.url(route));
    await expect(other.locator('main h1')).toBeVisible();
    await other.waitForLoadState('networkidle');
  }

  await finish(page, 'Ukončit oddíl');
  await expect(page.getByRole('heading', { name: /^Připraveno:/ })).toBeVisible();
  await other.reload();
  await other.waitForLoadState('networkidle');
  await page.getByRole('button', { name: /^Spustit: / }).click();
  await expect(heading(page, 4)).toBeVisible();
  await option(page, 'A').click();
  await saved(page);
  await other.goto(app.url(''));
  await other.waitForLoadState('networkidle');
  expect(app.keyReads()).toBe(0);
  await other.close();

  await finish(page, 'Odevzdat');
  // 1 + 1 správně, 1 špatně, neúplná a dvě prázdné: 3 + 3 - 1 = 5 třetin.
  await expect(page.locator('[data-score]')).toContainText('1,67');
  // Totéž počítadlo čtení po odevzdání zachytí, takže předchozí nula něco znamená.
  await expect.poll(app.keyReads).toBeGreaterThan(0);

  await expect(page.getByRole('button', { name: 'Špatné (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Úloha 3, neúplné' }).click();
  await expect(page.getByRole('group', { name: '2. výběr (E–H)' })).toContainText('nevyplněno');
  await expect(page.getByRole('img', { name: /Zadání úlohy 3/ })).toBeVisible();
});

test('obě skupiny správně dávají správnou úlohu', async ({ page, app }) => {
  await start(page, app, 'Spustit oddíl: Syntetický verbální oddíl');
  await next(page).click();
  await next(page).click();
  await option(page, 'A').click();
  await option(page, 'E').click();
  await expect(page.getByRole('button', { name: 'Úloha 3 A E, zodpovězená' })).toBeVisible();
  await saved(page);
  await finish(page, 'Odevzdat');
  await expect(page.getByRole('button', { name: 'Úloha 3, správně' })).toBeVisible();
});

test('obnovení stránky zachová odpovědi, pozici a čas', async ({ page, app }) => {
  await start(page, app);
  await next(page).click();
  await option(page, 'C').click();
  await saved(page);
  await page.reload();
  await expect(heading(page, 2)).toBeVisible();
  await expect(option(page, 'C')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('timer')).not.toHaveText('10:00');
});

test('zavření celého prohlížeče: pokus pokračuje na stejném profilu', async ({
  app,
  playwright,
  browserName,
  channel,
}, info) => {
  const profile = info.outputPath('profil');
  const launch = () =>
    playwright[browserName].launchPersistentContext(profile, { channel, locale: 'cs-CZ' });
  let context = await launch();
  let page = context.pages()[0] ?? (await context.newPage());
  await app.upload(page, zipOf(await testFiles()));
  await start(page, app);
  await option(page, 'D').click();
  await saved(page);
  const address = page.url();
  await context.close();

  context = await launch();
  page = context.pages()[0] ?? (await context.newPage());
  await page.goto(address);
  await expect(option(page, 'D')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('timer')).toBeVisible();
  await context.close();
});

test('vypršení času: oddíl se uzavře sám a druhý čeká na spuštění', async ({ page, app }) => {
  await page.clock.install();
  await start(page, app);
  await option(page, 'A').click();
  await saved(page);
  await page.clock.fastForward((LIMIT_SECONDS + 1) * 1000);
  await expect(page.getByText('čas vypršel', { exact: false })).toBeVisible();
  expect(app.keyReads()).toBe(0);
  await page.getByRole('button', { name: /^Spustit: / }).click();
  await page.clock.fastForward((LIMIT_SECONDS + 1) * 1000);
  await expect(page.getByText('Čas vypršel, pokus je odevzdaný')).toBeVisible();
  await expect(page.locator('[data-score]')).toContainText('1');
});

test('čas vyprší při zavřené stránce', async ({ page, app }) => {
  await page.clock.install();
  await start(page, app, 'Spustit oddíl: Syntetický verbální oddíl');
  const address = page.url();
  await page.goto('about:blank');
  await page.clock.fastForward((LIMIT_SECONDS + 1) * 1000);
  await page.goto(address);
  await expect(page.getByText('Čas vypršel, pokus je odevzdaný')).toBeVisible();
});

test('dvě záložky: pokus drží jen první a druhá ho po zavření převezme', async ({
  page,
  context,
  app,
}) => {
  await start(page, app);
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(second.getByText('Tento pokus je otevřený v jiné záložce')).toBeVisible();
  await option(page, 'B').click();
  await saved(page);
  await page.close();
  await expect(option(second, 'B')).toHaveAttribute('aria-pressed', 'true');
});

test('smazání pokusu otevřeného v jiné záložce se odmítne', async ({ page, context, app }) => {
  await completeFullTest(page, app);
  const second = await context.newPage();
  await second.goto(app.url('vysledky'));
  const remove = async () => {
    await second.getByRole('button', { name: /^Smazat pokus / }).click();
    await second.getByRole('dialog').getByRole('button', { name: 'Smazat', exact: true }).click();
  };
  await remove();
  await expect(second.getByRole('alert')).toContainText('otevřený v jiné záložce');
  await expect(second.getByRole('link', { name: 'Rozbor' })).toBeVisible();
  // Ani úplný reset otevřený pokus nesmaže.
  await second.goto(app.url('nastaveni'));
  await second.getByRole('button', { name: 'Smazat všechna data…' }).click();
  await second.getByRole('button', { name: 'Smazat všechno' }).click();
  await expect(second.getByRole('alert')).toContainText('otevřený v jiné záložce');

  await page.close();
  await second.goto(app.url('vysledky'));
  // Zámek zavřené záložky prohlížeč uvolňuje se zpožděním.
  await expect
    .poll(() => second.evaluate(async () => (await navigator.locks.query()).held?.length))
    .toBe(0);
  await remove();
  await expect(second.getByText('Zatím žádný odevzdaný pokus')).toBeVisible();
});

test('neuložená odpověď: varování při odchodu v aplikaci i při zavření', async ({ page, app }) => {
  await start(page, app);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'responses') throw new DOMException('E2E', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await option(page, 'A').click();
  await expect(page.locator('[data-save="error"]')).toBeVisible();

  await page.getByRole('link', { name: 'Katalog', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Odejít bez uložení?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Zůstat' }).click();
  await expect(page).toHaveURL(/pokus\//);

  const warned = page.waitForEvent('dialog');
  void page.close({ runBeforeUnload: true });
  const native = await warned;
  expect(native.type()).toBe('beforeunload');
  await native.dismiss();
  expect(page.isClosed()).toBe(false);
});

test('posun hodin zpět čas nepřidá a ukáže upozornění', async ({ page, app }) => {
  await page.addInitScript(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + ((window as unknown as { skew?: number }).skew ?? 0);
  });
  const skew = (ms: number) =>
    page.evaluate((v) => ((window as unknown as { skew: number }).skew = v), ms);
  const seconds = async () => {
    const [m, s] = (await page.getByRole('timer').innerText()).split(':').map(Number);
    return m! * 60 + s!;
  };
  await start(page, app);
  await page.waitForTimeout(1500);
  const before = await seconds();
  await skew(-3_600_000);
  await expect(page.getByText('Systémové hodiny se během pokusu posunuly')).toBeVisible();
  await expect.poll(seconds).toBeLessThan(before);

  // Po obnovení stránky kotva chybí; hodiny před začátkem oddílu se aspoň ohlásí.
  await page.addInitScript(() => ((window as unknown as { skew: number }).skew = -3_600_000));
  await page.reload();
  await expect(page.getByText('Systémové hodiny se během pokusu posunuly')).toBeVisible();
});

test('posun hodin dopředu (i probuzení z uspání) se počítá do času', async ({ page, app }) => {
  await page.addInitScript(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + ((window as unknown as { skew?: number }).skew ?? 0);
  });
  await start(page, app);
  await page.evaluate(() => ((window as unknown as { skew: number }).skew = 300_000));
  await expect(page.getByRole('timer')).toHaveText(/^0?4:/);
  await expect(page.getByText('Systémové hodiny se během pokusu posunuly')).toBeVisible();
});

test('posun hodin, který test ukončí, je vidět i u výsledku', async ({ page, app }) => {
  await page.addInitScript(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + ((window as unknown as { skew?: number }).skew ?? 0);
  });
  await start(page, app);
  await finish(page, 'Ukončit oddíl');
  await page.getByRole('button', { name: /^Spustit: / }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.evaluate(() => ((window as unknown as { skew: number }).skew = 3_600_000));
  await expect(page.locator('[data-score]')).toBeVisible();
  await expect(page.getByText('Systémové hodiny se během pokusu posunuly')).toBeVisible();
});

test('s dokončeným pokusem v historii se klíč během dalšího nečte', async ({
  page,
  context,
  app,
}) => {
  await completeFullTest(page, app);
  const finished = page.url().split('#/')[1]!;
  await start(page, app);
  const before = app.keyReads();

  // Stránky, které u dokončených pokusů klíč jinak načítají.
  const browse = async () => {
    for (const route of ['', 'vysledky', 'procvicovani', finished]) {
      const other = await context.newPage();
      await other.goto(app.url(route));
      await expect(other.locator('main h1')).toBeVisible();
      await other.waitForLoadState('networkidle');
      if (route === finished)
        await expect(other.getByText('Máte rozpracovaný jiný pokus')).toBeVisible();
      await other.close();
    }
  };
  await browse();
  await finish(page, 'Ukončit oddíl');
  await browse();
  expect(app.keyReads()).toBe(before);

  await page.getByRole('button', { name: /^Spustit: / }).click();
  await finish(page, 'Odevzdat');
  await expect(page.locator('[data-score]')).toBeVisible();
  await expect.poll(app.keyReads).toBeGreaterThan(before);
});
