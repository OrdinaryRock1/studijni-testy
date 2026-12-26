/** Vybrané soubory → obrázky konceptu. Rozhoduje obsah souboru, ne přípona. */
import type { NewImage } from '../../data/db/drafts';
import { recognizeFileName, type DraftFile } from '../../domain/draft';
import { sniffImage } from '../../domain/imageType';
import { formatMegabytes, LIMITS } from '../../domain/limits';

export interface ReadImages {
  files: DraftFile[];
  images: NewImage[];
  rejected: string[];
}

export async function readImages(
  chosen: readonly File[],
  existing: readonly DraftFile[],
  newId: () => string = () => crypto.randomUUID(),
): Promise<ReadImages> {
  const result: ReadImages = { files: [], images: [], rejected: [] };
  let total = existing.reduce((sum, f) => sum + f.size, 0);
  const sorted = [...chosen].sort((a, b) => a.name.localeCompare(b.name, 'cs', { numeric: true }));
  for (const file of sorted) {
    if (file.size > LIMITS.imageBytes) {
      result.rejected.push(`„${file.name}“ je větší než ${formatMegabytes(LIMITS.imageBytes)}.`);
      continue;
    }
    if (total + file.size > LIMITS.totalImageBytes) {
      result.rejected.push(
        `„${file.name}“: obrázky testu by dohromady přesáhly ${formatMegabytes(LIMITS.totalImageBytes)}.`,
      );
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!sniffImage(bytes)) {
      result.rejected.push(`„${file.name}“ není obrázek PNG, JPG ani WEBP.`);
      continue;
    }
    total += file.size;
    const id = newId();
    result.files.push({ id, name: file.name, size: file.size, ...recognizeFileName(file.name) });
    result.images.push({ id, bytes });
  }
  return result;
}
