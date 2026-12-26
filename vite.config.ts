import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Web běží na GitHub Pages v podadresáři repozitáře.
  base: '/studijni-testy/',
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // E2E testy spouští Playwright.
    exclude: ['**/node_modules/**', 'e2e/**'],
  },
});
