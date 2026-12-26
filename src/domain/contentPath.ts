/**
 * Bezpečné relativní cesty k souborům obsahu. Cesty z JSON jsou nedůvěryhodný vstup:
 * nesmí vést mimo složku testu ani na cizí adresu.
 */

export type PathCheck = { ok: true; normalized: string } | { ok: false; reason: string };

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Textová kontrola relativní cesty. Vrací normalizovanou podobu bez úvodního `./`. */
export function checkRelativeContentPath(raw: unknown): PathCheck {
  if (typeof raw !== 'string' || raw.length === 0) return fail('Cesta musí být neprázdný řetězec.');
  if (raw.length > 200) return fail('Cesta je příliš dlouhá.');
  if (CONTROL.test(raw)) return fail('Cesta obsahuje řídicí znaky.');
  if (raw.includes('\\')) return fail('Cesta nesmí obsahovat zpětná lomítka.');
  if (raw.includes('%')) return fail('Cesta nesmí obsahovat procentové kódování.');
  if (raw.includes('?') || raw.includes('#'))
    return fail('Cesta nesmí obsahovat dotaz ani fragment.');
  if (SCHEME.test(raw)) return fail('Cesta nesmí obsahovat schéma (např. https:, data:).');
  if (raw.startsWith('/')) return fail('Cesta musí být relativní (nesmí začínat lomítkem).');

  const withoutDot = raw.startsWith('./') ? raw.slice(2) : raw;
  const segments = withoutDot.split('/');
  for (const segment of segments) {
    if (segment === '') return fail('Cesta obsahuje prázdný segment.');
    if (segment === '.' || segment === '..') return fail('Cesta nesmí obsahovat „.“ ani „..“.');
  }
  return { ok: true, normalized: withoutDot };
}

function fail(reason: string): PathCheck {
  return { ok: false, reason };
}
