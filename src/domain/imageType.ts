/** Podporované obrázky. Rozhoduje obsah souboru (první bajty), ne přípona ani typ od prohlížeče. */
export type ImageType = 'png' | 'jpg' | 'webp';

export const IMAGE_MIME: Record<ImageType, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPG = [0xff, 0xd8, 0xff];

const startsWith = (bytes: Uint8Array, magic: readonly number[], at = 0) =>
  magic.every((value, i) => bytes[at + i] === value);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

export function sniffImage(bytes: Uint8Array): ImageType | null {
  if (bytes.length > PNG.length && startsWith(bytes, PNG)) return 'png';
  if (bytes.length > JPG.length && startsWith(bytes, JPG)) return 'jpg';
  if (bytes.length > 12 && startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8))
    return 'webp';
  return null;
}

/** Typ, který odpovídá příponě cesty; `.jpeg` je totéž co `.jpg`. */
export function typeOfPath(path: string): ImageType | null {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (extension === 'jpeg' || extension === 'jpg') return 'jpg';
  return extension === 'png' || extension === 'webp' ? extension : null;
}
