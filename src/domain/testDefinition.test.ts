import { makeScoring, makeTimedTest, rawTestJson } from '../test/fixtures';
import {
  contentFingerprint,
  countQuestions,
  flattenQuestions,
  parseTestDefinition,
  questionSchema,
} from './testDefinition';

function mutate(fn: (raw: any) => void) {
  const raw = rawTestJson();
  fn(raw);
  return parseTestDefinition(raw);
}

describe('parseTestDefinition', () => {
  it('přijme platnou definici a doplní výchozí null hodnoty', () => {
    const result = parseTestDefinition(rawTestJson());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.answerKey).toBeNull();
    expect(result.data.explanations).toBeNull();
    expect(result.data.scoring).toBeNull();
    expect(result.data.sections[0]?.timeLimitSeconds).toBeNull();
    expect(result.data.metadata.date).toBeNull();
  });

  it('odmítne neznámou verzi schématu s čitelným hlášením', () => {
    const result = mutate((r) => (r.schemaVersion = 2));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatch(/nepodporovaná verze schématu/);
  });

  it('odmítne chybějící verzi schématu', () => {
    const result = mutate((r) => delete r.schemaVersion);
    expect(result.ok).toBe(false);
  });

  it.each([
    ['correctAnswer', (q: any) => (q.correctAnswer = 'A')],
    ['answer', (q: any) => (q.answer = 'B')],
    ['correct', (q: any) => (q.correct = true)],
    ['bold', (q: any) => (q.bold = ['A'])],
  ])('odmítne pole „%s“ u otázky (klíč se nesmí dostat do test.json)', (_n, fn) => {
    const result = mutate((r) => fn(r.sections[0].questions[0]));
    expect(result.ok).toBe(false);
  });

  it('odmítne vložený klíč na úrovni testu', () => {
    expect(mutate((r) => (r.answers = { 'sq-1': 'A' })).ok).toBe(false);
    expect(
      mutate((r) => (r.answerKey = { file: 'answer-key.json', status: 'verified', answers: {} }))
        .ok,
    ).toBe(false);
  });

  it('bodování: jen úplná pravidla v celých třetinách, nebo null', () => {
    const ok = makeScoring();
    expect(mutate((r) => (r.scoring = null)).ok).toBe(true);
    expect(mutate((r) => (r.scoring = ok)).ok).toBe(true);
    for (const bad of [
      { correct: 1, wrong: -0.25 },
      { ...ok, wrong: -1 / 3 },
      { ...ok, wrong: 1 },
      { ...ok, version: undefined },
      { ...ok, bonus: 1 },
    ])
      expect(mutate((r) => (r.scoring = bad)).ok).toBe(false);
  });

  it('test se skupinami možností potřebuje pravidlo pro skupiny', () => {
    const raw = (scoring: unknown) => JSON.parse(JSON.stringify({ ...makeTimedTest(), scoring }));
    expect(parseTestDefinition(raw(makeScoring())).ok).toBe(true);
    expect(parseTestDefinition(raw(makeScoring({ multiGroup: null }))).ok).toBe(false);
  });

  it('změna bodování nemění otisk obsahu', () => {
    const a = makeTimedTest();
    expect(contentFingerprint({ ...a, scoring: makeScoring() })).toBe(contentFingerprint(a));
  });

  it('odmítne nebezpečné cesty k obrázkům', () => {
    for (const image of [
      '../x.png',
      'https://evil/x.png',
      '//evil/x.png',
      'questions/../x.png',
      'other/x.png',
      'questions/x.gif',
      'questions/x.pdf',
    ]) {
      expect(mutate((r) => (r.sections[0].questions[0].image = image)).ok).toBe(false);
    }
  });

  it('přijme ./questions/ i questions/', () => {
    expect(mutate((r) => (r.sections[0].questions[0].image = './questions/x.webp')).ok).toBe(true);
  });

  it('odmítne duplicitní id oddílů a otázek a obrázků', () => {
    expect(mutate((r) => (r.sections[1].id = r.sections[0].id)).ok).toBe(false);
    expect(mutate((r) => (r.sections[1].questions[0].id = 'sq-1')).ok).toBe(false);
    expect(mutate((r) => (r.sections[1].questions[0].image = 'questions/sq-1.png')).ok).toBe(false);
  });

  it('odmítne duplicitní pořadí', () => {
    expect(mutate((r) => (r.sections[1].order = 1)).ok).toBe(false);
    expect(mutate((r) => (r.sections[0].questions[1].order = 1)).ok).toBe(false);
  });

  it('odmítne neplatné možnosti', () => {
    expect(mutate((r) => (r.sections[0].questions[0].options = ['A'])).ok).toBe(false);
    expect(mutate((r) => (r.sections[0].questions[0].options = ['A', 'A'])).ok).toBe(false);
    expect(mutate((r) => (r.sections[0].questions[0].options = ['A', 'Z'])).ok).toBe(false);
    expect(mutate((r) => delete r.sections[0].questions[0].options).ok).toBe(false);
  });

  it('timeLimitSeconds musí být kladné celé číslo nebo null; 0 ani záporné ne', () => {
    expect(mutate((r) => (r.sections[0].timeLimitSeconds = 0)).ok).toBe(false);
    expect(mutate((r) => (r.sections[0].timeLimitSeconds = -5)).ok).toBe(false);
    expect(mutate((r) => (r.sections[0].timeLimitSeconds = 1.5)).ok).toBe(false);
    const ok = mutate((r) => (r.sections[0].timeLimitSeconds = 600));
    expect(ok.ok && ok.data.sections[0]?.timeLimitSeconds).toBe(600);
  });

  it('odmítne neplatné id a datum', () => {
    expect(mutate((r) => (r.id = 'Velká Písmena')).ok).toBe(false);
    expect(mutate((r) => (r.id = '../x')).ok).toBe(false);
    expect(mutate((r) => (r.metadata.date = '2024-13')).ok).toBe(false);
    expect(mutate((r) => (r.metadata.date = '2024-05')).ok).toBe(true);
    expect(mutate((r) => (r.metadata.date = '2024-05-17')).ok).toBe(true);
  });

  it('odmítne soubor klíče s jiným názvem než answer-key.json', () => {
    expect(
      mutate((r) => (r.answerKey = { file: '../answer-key.json', status: 'verified' })).ok,
    ).toBe(false);
    expect(mutate((r) => (r.answerKey = { file: 'answer-key.json', status: 'verified' })).ok).toBe(
      true,
    );
    expect(mutate((r) => (r.answerKey = { file: 'answer-key.json', status: 'maybe' })).ok).toBe(
      false,
    );
  });

  it('odmítne ne-objekt', () => {
    expect(parseTestDefinition(null).ok).toBe(false);
    expect(parseTestDefinition([]).ok).toBe(false);
    expect(parseTestDefinition('x').ok).toBe(false);
  });
});

describe('pomocné funkce', () => {
  const parsed = parseTestDefinition(rawTestJson());
  if (!parsed.ok) throw new Error('fixture');
  const test = parsed.data;

  it('flattenQuestions řadí podle oddílů a pořadí', () => {
    expect(flattenQuestions(test).map((q) => q.question.id)).toEqual(['sq-1', 'sq-2', 'sq-3']);
    expect(countQuestions(test)).toBe(3);
  });

  it('contentFingerprint nezávisí na názvu, metadatech, limitech, tématech, klíči ani verzi', () => {
    const a = contentFingerprint(test);
    const changed = structuredClone(test);
    changed.contentVersion = 'jina';
    changed.title = 'Jiný název';
    changed.metadata.verified = true;
    changed.metadata.variant = 'Z';
    changed.sections[0]!.timeLimitSeconds = 900;
    changed.sections[0]!.questions[0]!.topicId = 'tema';
    changed.answerKey = { file: 'answer-key.json', status: 'verified' };
    changed.explanations = { file: 'explanations.json' };
    expect(contentFingerprint(changed)).toBe(a);
  });

  it('contentFingerprint nezávisí na pořadí prvků v poli, ale na hodnotě order', () => {
    const shuffled = structuredClone(test);
    shuffled.sections.reverse();
    shuffled.sections[1]!.questions.reverse();
    expect(contentFingerprint(shuffled)).toBe(contentFingerprint(test));
  });

  it.each([
    ['změna obrázku', (t: any) => (t.sections[0].questions[0].image = 'questions/jiny.png')],
    ['změna pořadí otázky', (t: any) => (t.sections[0].questions[0].order = 9)],
    ['změna možností', (t: any) => (t.sections[0].questions[0].options = ['A', 'B'])],
    ['změna id otázky', (t: any) => (t.sections[0].questions[0].id = 'jine-id')],
    ['změna pořadí oddílu', (t: any) => (t.sections[0].order = 5)],
    ['odebrání otázky', (t: any) => t.sections[0].questions.pop()],
  ])('contentFingerprint se mění při: %s', (_name, mutate) => {
    const changed = structuredClone(test);
    mutate(changed);
    expect(contentFingerprint(changed)).not.toBe(contentFingerprint(test));
  });
});

describe('skupiny možností otázky', () => {
  const base = { id: 'q-7', order: 7, image: 'questions/q-7.png' };
  const groups = [
    { id: 'g1', options: ['A', 'B', 'C', 'D'] },
    { id: 'g2', options: ['E', 'F', 'G', 'H'] },
  ];

  it('přijme A–D + E–H, pokud skupiny dohromady dávají `options`', () => {
    const r = questionSchema.safeParse({
      ...base,
      options: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      optionGroups: groups,
    });
    expect(r.success).toBe(true);
  });

  it('odmítne skupiny, které nedávají `options`, a opakované skupiny', () => {
    expect(
      questionSchema.safeParse({ ...base, options: ['A', 'B', 'C', 'D'], optionGroups: groups })
        .success,
    ).toBe(false);
    expect(
      questionSchema.safeParse({
        ...base,
        options: ['A', 'B', 'C', 'D', 'A', 'B', 'C', 'D'],
        optionGroups: [groups[0], { ...groups[0] }],
      }).success,
    ).toBe(false);
  });

  it('otázka bez skupin zůstává platná a nic nepřidává', () => {
    const r = questionSchema.safeParse({ ...base, options: ['A', 'B', 'C', 'D'] });
    expect(r.success && r.data.optionGroups).toBeUndefined();
  });
});
