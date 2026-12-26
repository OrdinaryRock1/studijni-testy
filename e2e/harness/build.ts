/** Jednou před testy: stejné produkční sestavení jako pro GitHub Pages, jen do vlastní složky. */
import { resolve } from 'node:path';
import { build } from 'vite';

// `E2E_DIST` dovolí pustit dva běhy (Edge a Firefox) vedle sebe.
export const DIST = resolve(process.env.E2E_DIST ?? 'e2e/.dist');

export default async function globalSetup() {
  await build({ logLevel: 'warn', build: { outDir: DIST, emptyOutDir: true } });
}
