/** Smyšlený test jako soubory složky testu (test.json, answer-key.json, obrázky). */
import { computeContentVersion } from '../domain/contentVersion';
import { parseTestDefinition } from '../domain/testDefinition';
import { pngBytes } from './fixtures';

export interface FixtureOptions {
  id?: string;
  title?: string;
  /** Mění obrázek první úlohy, takže i verzi obsahu. */
  seed?: number;
  /** Úprava surového test.json před výpočtem verze. */
  patchTest?: (test: any) => void;
  /** Úprava surového klíče. */
  patchKey?: (key: any) => void;
}

const FOUR = ['A', 'B', 'C', 'D'];
const SECOND = ['E', 'F', 'G', 'H'];
export const encodeText = (text: string) => new TextEncoder().encode(text);

export async function packageFixture(options: FixtureOptions = {}) {
  const { id = 'zkusebni-test', title = 'Smyšlený test', seed = 0 } = options;
  const images = new Map<string, Uint8Array>([
    ['questions/q-01.png', pngBytes(1 + seed)],
    ['questions/q-02.png', pngBytes(2)],
    ['questions/q-03.png', pngBytes(3)],
    ['questions/text-02-03.png', pngBytes(4)],
  ]);
  const question = (n: number) => ({
    id: `q-0${n}`,
    order: n,
    image: `questions/q-0${n}.png`,
    options: FOUR,
  });
  const test: any = {
    schemaVersion: 1,
    id,
    contentVersion: 'x',
    title,
    metadata: { source: 'smyšlená data', verified: true },
    sections: [
      {
        id: 'prvni',
        title: 'První oddíl',
        order: 1,
        timeLimitSeconds: 600,
        questions: [
          question(1),
          { ...question(2), sharedImages: ['questions/text-02-03.png'] },
          {
            ...question(3),
            sharedImages: ['questions/text-02-03.png'],
            options: [...FOUR, ...SECOND],
            optionGroups: [
              { id: 'g1', options: FOUR },
              { id: 'g2', options: SECOND },
            ],
          },
        ],
      },
    ],
    answerKey: { file: 'answer-key.json', status: 'verified' },
    scoring: {
      version: 'v1',
      unit: 'third',
      correct: 3,
      wrong: -1,
      unanswered: 0,
      source: 'smyšlené',
      multiGroup: { rule: 'all-or-wrong', incomplete: 0, note: 'smyšlené' },
    },
  };
  options.patchTest?.(test);
  const parsed = parseTestDefinition(test);
  if (parsed.ok)
    test.contentVersion = await computeContentVersion(parsed.data, images).catch(() => 'x');
  const key: any = {
    schemaVersion: 1,
    testId: test.id,
    testContentVersion: test.contentVersion,
    keyVersion: 'k1',
    status: 'verified',
    verifiedAt: '2026-01-01T00:00:00.000Z',
    answers: { 'q-01': 'A', 'q-02': 'B', 'q-03': { g1: 'C', g2: 'H' } },
  };
  options.patchKey?.(key);
  return new Map<string, Uint8Array>([
    ['test.json', encodeText(JSON.stringify(test))],
    ['answer-key.json', encodeText(JSON.stringify(key))],
    ...images,
  ]);
}
