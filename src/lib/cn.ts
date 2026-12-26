/** Spojí CSS třídy a vynechá nepravdivé hodnoty. */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
