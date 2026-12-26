import { makeSyntheticKey, makeSyntheticTest } from '../test/fixtures';
import { checkAnswerKey, parseAnswerKey } from './answerKey';

const verifiedTest = () =>
  makeSyntheticTest({ answerKey: { file: 'answer-key.json', status: 'verified' } });

describe('parseAnswerKey', () => {
  it('přijme platný klíč', () => {
    expect(parseAnswerKey(makeSyntheticKey()).ok).toBe(true);
  });
  it('ověřený klíč vyžaduje verifiedAt, neověřený ho nesmí mít', () => {
    expect(parseAnswerKey(makeSyntheticKey({ verifiedAt: null })).ok).toBe(false);
    expect(parseAnswerKey(makeSyntheticKey({ status: 'unverified' })).ok).toBe(false);
    expect(parseAnswerKey(makeSyntheticKey({ status: 'unverified', verifiedAt: null })).ok).toBe(
      true,
    );
  });
  it('odmítne odpověď mimo A–E, neznámá pole a neznámou verzi', () => {
    expect(parseAnswerKey({ ...makeSyntheticKey(), answers: { 'sq-1': 'Z' } }).ok).toBe(false);
    expect(parseAnswerKey({ ...makeSyntheticKey(), extra: true }).ok).toBe(false);
    expect(parseAnswerKey({ ...makeSyntheticKey(), schemaVersion: 2 }).ok).toBe(false);
  });
});

describe('checkAnswerKey', () => {
  it('použitelný klíč: oba stavy verified, verze shodná, plné pokrytí', () => {
    const r = checkAnswerKey(verifiedTest(), makeSyntheticKey());
    expect(r.usable).toBe(true);
    expect(r.reasons).toEqual([]);
    expect(r.coverage).toMatchObject({ total: 3, covered: 3, missing: [], unknown: [] });
  });

  it('test bez odkazu na klíč → „Klíč odpovědí není k dispozici“', () => {
    const r = checkAnswerKey(makeSyntheticTest(), makeSyntheticKey());
    expect(r.usable).toBe(false);
    expect(r.reasons).toEqual(['Klíč odpovědí není k dispozici.']);
  });

  it('klíč nenačtený (null) není použitelný', () => {
    expect(checkAnswerKey(verifiedTest(), null).usable).toBe(false);
  });

  it('nesoulad stavů: test unverified, klíč verified → nepoužitelný', () => {
    const t = makeSyntheticTest({ answerKey: { file: 'answer-key.json', status: 'unverified' } });
    expect(checkAnswerKey(t, makeSyntheticKey()).usable).toBe(false);
  });

  it('nesoulad stavů: test verified, klíč unverified → nepoužitelný', () => {
    const key = makeSyntheticKey({ status: 'unverified', verifiedAt: null });
    expect(checkAnswerKey(verifiedTest(), key).usable).toBe(false);
  });

  it('jiná verze obsahu nebo jiný test → nepoužitelný', () => {
    expect(
      checkAnswerKey(verifiedTest(), makeSyntheticKey({ testContentVersion: 'v0' })).usable,
    ).toBe(false);
    expect(checkAnswerKey(verifiedTest(), makeSyntheticKey({ testId: 'jiny' })).usable).toBe(false);
  });

  it('částečný klíč je nepoužitelný a hlásí pokrytí', () => {
    const r = checkAnswerKey(verifiedTest(), makeSyntheticKey({ answers: { 'sq-1': 'A' } }));
    expect(r.usable).toBe(false);
    expect(r.coverage).toMatchObject({ total: 3, covered: 1, missing: ['sq-2', 'sq-3'] });
  });

  it('neznámá otázka v klíči a odpověď mimo možnosti otázky → nepoužitelný', () => {
    const extra = checkAnswerKey(
      verifiedTest(),
      makeSyntheticKey({ answers: { 'sq-1': 'A', 'sq-2': 'B', 'sq-3': 'C', 'sq-9': 'A' } }),
    );
    expect(extra.usable).toBe(false);
    expect(extra.coverage?.unknown).toEqual(['sq-9']);
    // sq-1 má jen A–C, odpověď D není platná
    const outside = checkAnswerKey(
      verifiedTest(),
      makeSyntheticKey({ answers: { 'sq-1': 'D', 'sq-2': 'B', 'sq-3': 'C' } }),
    );
    expect(outside.usable).toBe(false);
  });
});

describe('otázky se skupinami možností (A–D + E–H)', () => {
  const grouped = () => {
    const t = verifiedTest();
    const q = t.sections[0]!.questions[0]!;
    q.options = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    q.optionGroups = [
      { id: 'g1', options: ['A', 'B', 'C', 'D'] },
      { id: 'g2', options: ['E', 'F', 'G', 'H'] },
    ];
    return { t, id: q.id };
  };
  const key = (id: string, answer: unknown) =>
    makeSyntheticKey({ answers: { ...makeSyntheticKey().answers, [id]: answer } as never });

  it('klíč s odpovědí za každou skupinu je použitelný', () => {
    const { t, id } = grouped();
    expect(checkAnswerKey(t, key(id, { g1: 'B', g2: 'G' })).usable).toBe(true);
  });

  it('jedna odpověď u otázky se skupinami, chybějící nebo cizí skupina i písmeno mimo skupinu nejsou použitelné', () => {
    const { t, id } = grouped();
    for (const answer of ['B', { g1: 'B' }, { g1: 'B', g2: 'A' }, { g1: 'B', g2: 'G', g3: 'A' }]) {
      expect(checkAnswerKey(t, key(id, answer)).usable, JSON.stringify(answer)).toBe(false);
    }
  });

  it('důvody nepoužitelnosti nikdy neprozradí písmeno odpovědi', () => {
    const { t, id } = grouped();
    for (const bad of ['B', { g1: 'H', g2: 'A' }])
      expect(checkAnswerKey(t, key(id, bad)).reasons.join(' ')).not.toMatch(/\b[A-H]\b/);
    expect(checkAnswerKey(verifiedTest(), key('sq-1', 'H')).reasons.join(' ')).not.toMatch(
      /\b[A-H]\b/,
    );
  });

  it('odpovědi po skupinách u otázky bez skupin nejsou použitelné', () => {
    expect(checkAnswerKey(verifiedTest(), key('sq-1', { g1: 'A' })).usable).toBe(false);
  });
});
