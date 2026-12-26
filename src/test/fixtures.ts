import type { DraftStore } from '../data/db/drafts';
import type { ContentStore } from '../data/db/content';
import type { AnswerKey } from '../domain/answerKey';
import type { Scoring } from '../domain/scoring';
import type { TestDefinition } from '../domain/testDefinition';

/**
 * SMYŠLENÁ TESTOVACÍ DATA; slouží výhradně k ověření logiky.
 */
export function makeSyntheticTest(overrides: Partial<TestDefinition> = {}): TestDefinition {
  return {
    schemaVersion: 1,
    id: 'synthetic-test',
    contentVersion: 'v1',
    title: 'SYNTETICKÝ TEST (není oficiální)',
    metadata: {
      source: 'syntetická vývojová data',
      verified: false,
      date: null,
      dateLabel: null,
      variant: null,
    },
    sections: [
      {
        id: 'synthetic-section-a',
        title: 'Syntetický oddíl A',
        order: 1,
        timeLimitSeconds: null,
        questions: [
          {
            id: 'sq-1',
            order: 1,
            image: 'questions/sq-1.png',
            options: ['A', 'B', 'C'],
            topicId: null,
          },
          {
            id: 'sq-2',
            order: 2,
            image: 'questions/sq-2.png',
            options: ['A', 'B', 'C'],
            topicId: null,
          },
        ],
      },
      {
        id: 'synthetic-section-b',
        title: 'Syntetický oddíl B',
        order: 2,
        timeLimitSeconds: null,
        questions: [
          {
            id: 'sq-3',
            order: 1,
            image: 'questions/sq-3.png',
            options: ['A', 'B', 'C', 'D'],
            topicId: null,
          },
        ],
      },
    ],
    answerKey: null,
    explanations: null,
    scoring: null,
    ...overrides,
  };
}

export function makeSyntheticKey(overrides: Partial<AnswerKey> = {}): AnswerKey {
  return {
    schemaVersion: 1,
    testId: 'synthetic-test',
    testContentVersion: 'v1',
    keyVersion: 'k1',
    status: 'verified',
    verifiedAt: '2026-01-01T00:00:00.000Z',
    answers: { 'sq-1': 'A', 'sq-2': 'B', 'sq-3': 'C' },
    ...overrides,
  };
}

/** Surová (nevalidovaná) podoba `test.json` pro testy parserů. */
/** Surový `test.json` syntetického testu s OVĚŘENÝMI metadaty (jen takový je „ready“). */
export function rawTestJson(): Record<string, unknown> {
  const t = makeSyntheticTest();
  t.metadata.verified = true;
  return JSON.parse(
    JSON.stringify({ ...t, answerKey: undefined, explanations: undefined, scoring: undefined }),
  );
}

/** Ověřený syntetický test se dvěma časovanými oddíly; otázka `tq-2` má dvě skupiny možností. */
export function makeTimedTest(overrides: Partial<TestDefinition> = {}): TestDefinition {
  const base = makeSyntheticTest();
  const abcd = ['A', 'B', 'C', 'D'] as const;
  const efgh = ['E', 'F', 'G', 'H'] as const;
  const plain = (n: number) => ({
    id: `tq-${n}`,
    order: n,
    image: `questions/tq-${n}.png`,
    options: [...abcd],
    topicId: null,
  });
  return {
    ...base,
    id: 'synthetic-timed',
    metadata: { ...base.metadata, verified: true },
    sections: [
      {
        id: 'verbal',
        title: 'Syntetický verbální',
        order: 1,
        timeLimitSeconds: 60,
        questions: [
          plain(1),
          {
            ...plain(2),
            options: [...abcd, ...efgh],
            optionGroups: [
              { id: 'g1', options: [...abcd] },
              { id: 'g2', options: [...efgh] },
            ],
          },
          plain(3),
        ],
      },
      {
        id: 'analytic',
        title: 'Syntetický analytický',
        order: 2,
        timeLimitSeconds: 90,
        questions: [plain(4), plain(5)],
      },
    ],
    ...overrides,
  };
}

/** Náhrada Web Locks: výlučný zámek, fronta čekajících a zrušení čekání signálem. */
export function makeLocks(): Pick<LockManager, 'request'> {
  const held = new Set<string>();
  const waiting: Array<{ name: string; grant: () => void }> = [];
  const request = (
    name: string,
    { signal, ifAvailable }: { signal?: AbortSignal; ifAvailable?: boolean },
    callback: (lock: { name: string } | null) => Promise<unknown>,
  ) =>
    new Promise((resolve, reject) => {
      const grant = () => {
        held.add(name);
        void Promise.resolve()
          .then(() => callback({ name }))
          .then(resolve, reject)
          .finally(() => {
            held.delete(name);
            const next = waiting.findIndex((w) => w.name === name);
            if (next >= 0) waiting.splice(next, 1)[0]!.grant();
          });
      };
      if (!held.has(name)) {
        grant();
        return;
      }
      if (ifAvailable) {
        resolve(callback(null));
        return;
      }
      const entry = { name, grant };
      waiting.push(entry);
      signal?.addEventListener('abort', () => {
        const at = waiting.indexOf(entry);
        if (at < 0) return;
        waiting.splice(at, 1);
        reject(new DOMException('zrušeno', 'AbortError'));
      });
    });
  return { request } as unknown as Pick<LockManager, 'request'>;
}

/** Syntetické bodování ve třetinách: +1, −1/3, 0; u dvou skupin neúplná 0. */
export const makeScoring = (overrides: Partial<Scoring> = {}): Scoring => ({
  version: 'synteticke-1',
  unit: 'third',
  correct: 3,
  wrong: -1,
  unanswered: 0,
  source: 'syntetická vývojová data',
  multiGroup: { rule: 'all-or-wrong', incomplete: 0, note: 'podle neoficiálního zdroje' },
  ...overrides,
});

/** `makeTimedTest` s ověřeným klíčem a bodováním. */
export const makeScoredTest = (overrides: Partial<TestDefinition> = {}): TestDefinition =>
  makeTimedTest({
    answerKey: { file: 'answer-key.json', status: 'verified' },
    scoring: makeScoring(),
    ...overrides,
  });

export const makeTimedKey = (overrides: Partial<AnswerKey> = {}): AnswerKey =>
  makeSyntheticKey({
    testId: 'synthetic-timed',
    answers: { 'tq-1': 'A', 'tq-2': { g1: 'B', g2: 'G' }, 'tq-3': 'C', 'tq-4': 'D', 'tq-5': 'A' },
    ...overrides,
  });

/** Nejmenší obsah, který aplikace pozná jako PNG (jen hlavička). */
export const pngBytes = (seed = 0): Uint8Array =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, seed]);

/** Obsah, který pro libovolný test vrací obrázek; ostatní operace testy obrazovek nepotřebují. */
export function stubDrafts(): DraftStore {
  const unused = async (): Promise<never> => {
    throw new Error('Tato operace se v testu nepoužívá.');
  };
  return {
    list: async () => [],
    get: async () => null,
    create: unused,
    save: unused,
    delete: unused,
    loadImage: unused,
    loadImages: unused,
  };
}

export function stubContent(): ContentStore {
  const unused = async (): Promise<never> => {
    throw new Error('Tato operace se v testu nepoužívá.');
  };
  return {
    listTests: async () => [],
    hasTest: async () => false,
    saveTest: unused,
    deleteTest: unused,
    loadKey: unused,
    loadImage: async () => ({ bytes: new Uint8Array(pngBytes()).buffer, type: 'png' }),
    loadPackage: unused,
  };
}
