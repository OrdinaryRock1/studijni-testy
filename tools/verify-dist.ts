/**
 * Kontrola sestaveného webu: do veřejného `dist/` se nesmí dostat test `osp-*`, PDF, ZIP ani klíč
 * odpovědí. Rozhodují jména souborů a u PDF, ZIPu a definice testu i obsah.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry) => {
      const full = join(dir, entry.name);
      return entry.isDirectory() ? [full, ...(await walk(full))] : [full];
    }),
  );
  return found.flat();
}

const NAME_RULES: Array<[RegExp, string]> = [
  [/(^|\/)osp-[^/]*(\/|$)/i, 'soubor nebo složka testu osp-*'],
  [/\.pdf$/i, 'PDF'],
  [/\.zip$/i, 'ZIP'],
  [/(^|\/)answer-key[^/]*\.json$/i, 'klíč odpovědí'],
  [/(^|\/)test\.json$/i, 'definice testu'],
];

function contentProblem(path: string, bytes: Buffer): string | null {
  const head = bytes.subarray(0, 4).toString('latin1');
  if (head === '%PDF') return 'PDF';
  if (head.startsWith('PK\u0003\u0004') || head.startsWith('PK\u0005\u0006')) return 'ZIP';
  if (!/\.json$/i.test(path)) return null;
  const text = bytes.toString('utf8');
  if (/"testContentVersion"/.test(text) && /"answers"/.test(text)) return 'klíč odpovědí';
  if (/"(id|testId)"\s*:\s*"osp-/.test(text)) return 'data testu osp-*';
  return null;
}

/** Nálezy, kvůli kterým build nesmí projít; prázdný seznam = v pořádku. */
export async function verifyDist(dist: string): Promise<string[]> {
  const problems: string[] = [];
  for (const full of await walk(dist)) {
    const path = relative(dist, full).split(sep).join('/');
    const named = NAME_RULES.find(([pattern]) => pattern.test(path));
    if (named) {
      problems.push(`${path}: ${named[1]}`);
      continue;
    }
    const bytes = await readFile(full).catch(() => null); // složka
    const problem = bytes && contentProblem(path, bytes);
    if (problem) problems.push(`${path}: ${problem}`);
  }
  return problems.sort();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const problems = await verifyDist(resolve('dist'));
  if (problems.length) {
    console.error('Kontrola sestaveného webu selhala:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log('Kontrola sestaveného webu: v pořádku.');
}
