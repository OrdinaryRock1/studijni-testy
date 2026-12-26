import { newDraft, recognizeFileName, type Draft } from '../domain/draft';

/** Smyšlený koncept s danými soubory, jedním vyplněným oddílem a názvem. */
export function draftWith(names: string[], patch: Partial<Draft> = {}): Draft {
  const files = names.map((name, i) => ({
    id: `f${i}`,
    name,
    size: 100,
    ...recognizeFileName(name),
  }));
  const max = Math.max(1, ...files.map((f) => f.number ?? 0));
  return {
    ...newDraft('koncept-1234-abcd', 1),
    title: 'Koncept',
    sections: [{ title: 'Oddíl 1', from: '1', to: String(max), minutes: '10' }],
    files,
    ...patch,
  };
}
