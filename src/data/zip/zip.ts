/**
 * Čtení ZIPu od uživatele (nedůvěryhodný vstup) a zápis exportu. Čte se jen centrální adresář;
 * velikosti se kontrolují předem i při rozbalování, takže hlavička, která lže, nic nezvětší.
 */
import { Inflate, zipSync, type Zippable } from 'fflate';
import { formatMegabytes, LIMITS } from '../../domain/limits';

export type ZipResult =
  { ok: true; files: Map<string, Uint8Array> } | { ok: false; errors: string[] };

class ZipError extends Error {}

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
/** Pomocné soubory systémů, které do testu nepatří a tiše se přeskočí. */
const JUNK = /(^|\/)(__MACOSX(\/|$)|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._[^/]*$)/i;
const FORBIDDEN = /\.(html?|xhtml|svgz?|xml|m?js)$/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Cesta z ZIPu jako relativní s `/`; `null` = složka. Nebezpečná cesta vyhodí chybu. */
function safePath(raw: string): string | null {
  // Starší nástroje ve Windows píšou zpětná lomítka.
  const path = raw.replace(/\\/g, '/');
  const bad = () => new ZipError(`ZIP obsahuje nebezpečnou cestu „${path.slice(0, 80)}“.`);
  if (path.length === 0 || path.length > 200 || CONTROL.test(path)) throw bad();
  if (path.startsWith('/') || path.includes(':')) throw bad();
  const directory = path.endsWith('/');
  const segments = (directory ? path.slice(0, -1) : path).split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) throw bad();
  return directory ? null : path;
}

function inflate(data: Uint8Array, size: number, name: string): Uint8Array {
  const out = new Uint8Array(size);
  let length = 0;
  let finished = false;
  const stream = new Inflate((chunk, final) => {
    if (length + chunk.length > size)
      throw new ZipError(`Soubor ${name} je po rozbalení větší, než ZIP uvádí.`);
    out.set(chunk, length);
    length += chunk.length;
    finished ||= final;
  });
  const STEP = 16 * 1024;
  for (let at = 0; at < data.length || at === 0; at += STEP)
    stream.push(data.subarray(at, at + STEP), at + STEP >= data.length);
  if (!finished || length !== size) throw new ZipError(`Soubor ${name} v ZIPu je poškozený.`);
  return out;
}

interface Entry {
  path: string;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
}

function directory(bytes: Uint8Array, view: DataView): Entry[] {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--)
    if (view.getUint32(at, true) === END) {
      end = at;
      break;
    }
  if (end < 0) throw new ZipError('Soubor není ZIP nebo je neúplný.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) !== 0 || count === 0xffff || at === 0xffffffff)
    throw new ZipError('Rozdělený ani ZIP64 archiv není podporovaný.');
  if (count > LIMITS.zipEntries)
    throw new ZipError(`ZIP obsahuje víc než ${LIMITS.zipEntries} položek.`);

  const entries: Entry[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== ENTRY) throw new ZipError('ZIP je poškozený.');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const entry = {
      method,
      crc: view.getUint32(at + 16, true),
      compressed: view.getUint32(at + 20, true),
      size,
      offset: view.getUint32(at + 42, true),
    };
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);

    const path = safePath(name);
    if (path === null || JUNK.test(path)) continue;
    if (FORBIDDEN.test(path))
      throw new ZipError(`ZIP obsahuje HTML, SVG nebo skript (${path}), takový soubor nepřijímám.`);
    if (flags & 1) throw new ZipError('Zaheslovaný ZIP není podporovaný.');
    if (method !== 0 && method !== 8)
      throw new ZipError(`Soubor ${path} používá nepodporovanou kompresi.`);
    if (seen.has(path.toLowerCase())) throw new ZipError(`ZIP obsahuje dvakrát soubor ${path}.`);
    seen.add(path.toLowerCase());
    const limit = /\.json$/i.test(path) ? LIMITS.jsonBytes : LIMITS.imageBytes;
    if (size > limit) throw new ZipError(`Soubor ${path} je větší než ${formatMegabytes(limit)}.`);
    total += size;
    if (total > LIMITS.unpackedBytes)
      throw new ZipError(
        `Obsah ZIPu je po rozbalení větší než ${formatMegabytes(LIMITS.unpackedBytes)}.`,
      );
    entries.push({ path, ...entry });
  }
  return entries;
}

function extract(bytes: Uint8Array, view: DataView, entry: Entry): Uint8Array {
  const { offset, compressed, size, path } = entry;
  if (view.getUint32(offset, true) !== LOCAL) throw new ZipError('ZIP je poškozený.');
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  if (start + compressed > bytes.length) throw new ZipError('ZIP je neúplný.');
  const data = bytes.subarray(start, start + compressed);
  if (entry.method === 0 && compressed !== size)
    throw new ZipError(`Soubor ${path} v ZIPu je poškozený.`);
  const out = entry.method === 0 ? data.slice() : inflate(data, size, path);
  if (crc32(out) !== entry.crc) throw new ZipError(`Soubor ${path} v ZIPu je poškozený.`);
  return out;
}

export function readZip(bytes: Uint8Array): ZipResult {
  try {
    if (bytes.length > LIMITS.zipBytes)
      throw new ZipError(`ZIP je větší než ${formatMegabytes(LIMITS.zipBytes)}.`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const files = new Map<string, Uint8Array>();
    for (const entry of directory(bytes, view)) files.set(entry.path, extract(bytes, view, entry));
    return { ok: true, files };
  } catch (error) {
    // Čtení mimo soubor (RangeError) a chyby rozbalení znamenají poškozený archiv.
    const message = error instanceof ZipError ? error.message : 'ZIP je poškozený.';
    return { ok: false, errors: [message] };
  }
}

/** Test smí být v kořeni ZIPu, nebo celý v jedné složce. */
export function testFolder(files: ReadonlyMap<string, Uint8Array>): ZipResult {
  if (files.has('test.json')) return { ok: true, files: new Map(files) };
  const paths = [...files.keys()];
  const prefix = paths[0]?.split('/')[0] + '/';
  if (paths.every((p) => p.startsWith(prefix)) && files.has(`${prefix}test.json`))
    return {
      ok: true,
      files: new Map([...files].map(([path, data]) => [path.slice(prefix.length), data])),
    };
  return {
    ok: false,
    errors: ['V ZIPu chybí test.json (musí být v kořeni ZIPu nebo v jedné složce s celým testem).'],
  };
}

export function writeZip(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const entries: Zippable = {};
  // Obrázky už komprimované jsou; znovu se nestlačují.
  for (const [path, data] of files)
    entries[path] = [data, { level: path.endsWith('.json') ? 6 : 0 }];
  return zipSync(entries);
}
