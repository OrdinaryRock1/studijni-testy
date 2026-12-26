/** SMYŠLENÝ obsah pro E2E testy. Vzniká za běhu v paměti a s ničím skutečným nesouvisí. */
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { writeZip } from '../../src/data/zip/zip';
import { computeContentVersion } from '../../src/domain/contentVersion';
import { parseTestDefinition } from '../../src/domain/testDefinition';

export const MAIN = 'synthetic-e2e';
export const SECOND = 'synthetic-e2e-b';
export const TITLE = 'SYNTETICKÝ test E2E';
export const LIMIT_SECONDS = 600;
/** `2` = novější vydání se změněnou první úlohou, `3` stejný obsah s jinou verzí klíče. */
export type Edition = 1 | 2 | 3;

/** Jednobarevný pruhovaný obrázek; `seed` mění vzor. */
export function png(seed: number, width = 760, height = 320): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const rows = Buffer.alloc((width + 1) * height, 0xff);
  for (let y = 0; y < height; y++) {
    rows[y * (width + 1)] = 0;
    if (y % (20 + seed) < 4) rows.fill(0x60, y * (width + 1) + 41, (y + 1) * (width + 1) - 40);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const FOUR = ['A', 'B', 'C', 'D'];
const SECOND_GROUP = ['E', 'F', 'G', 'H'];
const SHARED = 'questions/text-4-5.png';

/** Soubory testu: dva oddíly po třech úlohách, dvojice u q-3, společný text u q-4 a q-5. */
export async function testFiles(
  id = MAIN,
  title = TITLE,
  seed = 0,
  edition: Edition = 1,
  /** Kolik nestlačitelných bajtů přidat za každý obrázek (pro zaplnění úložiště). */
  padding = 0,
): Promise<Map<string, Uint8Array>> {
  const images = new Map<string, Uint8Array>([[SHARED, png(seed + 30, 2000, 400)]]);
  const answers: Record<string, unknown> = {};
  const section = (sectionId: string, name: string, order: number, first: number) => ({
    id: sectionId,
    title: name,
    order,
    timeLimitSeconds: LIMIT_SECONDS,
    questions: [0, 1, 2].map((i) => {
      const n = first + i;
      const two = order === 1 && i === 2;
      const image = `questions/q-${n}.png`;
      images.set(image, png(seed + n + (edition === 2 && n === 1 ? 17 : 0)));
      // Správná odpověď je u všech syntetických úloh stejná; testy ji potřebují znát.
      answers[`q-${n}`] = two ? { g1: 'A', g2: 'E' } : 'A';
      return {
        id: `q-${n}`,
        order: n,
        image,
        ...(n >= 4 && n <= 5 ? { sharedImages: [SHARED] } : {}),
        options: two ? [...FOUR, ...SECOND_GROUP] : FOUR,
        ...(two && {
          optionGroups: [
            { id: 'g1', options: FOUR },
            { id: 'g2', options: SECOND_GROUP },
          ],
        }),
      };
    }),
  });
  const test = {
    schemaVersion: 1,
    id,
    contentVersion: 'x',
    title,
    metadata: { source: 'syntetická data E2E', verified: true, date: '2024-05', variant: 'S' },
    sections: [
      section('verbalni', 'Syntetický verbální oddíl', 1, 1),
      section('analyticky', 'Syntetický analytický oddíl', 2, 4),
    ],
    answerKey: { file: 'answer-key.json', status: 'verified' },
    scoring: {
      version: 'synteticke-1',
      unit: 'third',
      correct: 3,
      wrong: -1,
      unanswered: 0,
      multiGroup: { rule: 'all-or-wrong', incomplete: 0, note: 'syntetické pravidlo' },
      source: 'syntetická data E2E',
    },
  };
  // Až teď jsou v `images` všechny obrázky.
  if (padding)
    for (const [path, data] of images)
      images.set(path, Buffer.concat([data, randomBytes(padding)]));
  const parsed = parseTestDefinition(test);
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  test.contentVersion = await computeContentVersion(parsed.data, images);
  const key = {
    schemaVersion: 1,
    testId: id,
    testContentVersion: test.contentVersion,
    keyVersion: edition === 3 ? 'k-2' : 'k-1',
    status: 'verified',
    verifiedAt: '2024-05-01T00:00:00.000Z',
    answers,
  };
  return new Map([
    ['test.json', Buffer.from(JSON.stringify(test))],
    ['answer-key.json', Buffer.from(JSON.stringify(key))],
    ...images,
  ]);
}

export const zipOf = (files: Map<string, Uint8Array>): Buffer => Buffer.from(writeZip(files));
