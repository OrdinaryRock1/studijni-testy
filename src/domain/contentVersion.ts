import { contentFingerprint, flattenQuestions, type TestDefinition } from './testDefinition';

export async function sha256(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  // Kopie do vlastního bufferu: `digest` chce ArrayBuffer, ne výřez z většího.
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Cesty všech obrázků v pořadí, v jakém vstupují do verze obsahu. */
export function imagePaths(test: TestDefinition): string[] {
  const plain = (path: string) => path.replace(/^\.\//, '');
  return flattenQuestions(test).flatMap(({ question }) => [
    plain(question.image),
    ...(question.sharedImages ?? []).map(plain),
  ]);
}

/**
 * `contentVersion`: hash kanonického popisu obsahu (`contentFingerprint`) a bajtů obrázků v pořadí
 * otázek. Klíč se váže na tuto hodnotu, takže jiné otázky nebo obrázky nezdědí platný klíč.
 */
export async function computeContentVersion(
  test: TestDefinition,
  images: ReadonlyMap<string, Uint8Array>,
): Promise<string> {
  const hashes: string[] = [];
  for (const path of imagePaths(test)) {
    const bytes = images.get(path);
    if (!bytes) throw new Error(`Chybí obrázek ${path}.`);
    hashes.push(await sha256(bytes));
  }
  return (await sha256(`${contentFingerprint(test)}|${hashes.join('')}`)).slice(0, 16);
}
