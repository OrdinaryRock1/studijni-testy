import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/harness/build.ts',
  outputDir: 'e2e/.results',
  fullyParallel: true,
  workers: 4,
  timeout: 60_000,
  reporter: [['list']],
  use: { locale: 'cs-CZ', trace: 'retain-on-failure' },
  projects: [
    // Edge nainstalovaný v systému; Firefox je sestavení Playwrightu (`npx playwright install firefox`).
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
});
