/**
 * Omezení obsahu testu. Stejná platí pro vytváření ze screenshotů, import i export, takže
 * exportovaný ZIP jde vždy znovu nahrát.
 */
const MB = 1024 * 1024;

export const LIMITS = {
  /** Velikost nahrávaného ZIPu. */
  zipBytes: 110 * MB,
  /** Součet velikostí rozbalených souborů. */
  unpackedBytes: 100 * MB,
  imageBytes: 10 * MB,
  /** Součet obrázků jednoho testu (zbytek do `unpackedBytes` je rezerva na JSON). */
  totalImageBytes: 96 * MB,
  jsonBytes: 2 * MB,
  zipEntries: 1000,
  questions: 500,
} as const;

export const formatMegabytes = (bytes: number): string => `${Math.round(bytes / MB)} MB`;
