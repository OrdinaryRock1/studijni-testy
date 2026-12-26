import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/harness/build.ts',
  outputDir: 'e2e/.results',
  fullyParallel: true,
  // Stroj na GitHubu je několikrát pomalejší: méně prohlížečů najednou a delší čekání.
  workers: process.env.CI ? 2 : 4,
  timeout: process.env.CI ? 120_000 : 60_000,
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  reporter: [['list']],
  use: { locale: 'cs-CZ', trace: 'retain-on-failure' },
  projects: [
    // Edge nainstalovaný v systému; Firefox je sestavení Playwrightu (`npx playwright install firefox`).
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
});
