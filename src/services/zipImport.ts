/**
 * Nahrání jednoho nebo více ZIPů. Soubory jdou jeden po druhém, takže je v paměti vždy nanejvýš
 * jeden rozbalený test; každý se ověří a uloží samostatně a chyba jednoho se ostatních netýká.
 * Stav drží jen názvy, ID a důvody, nikdy obsah testu ani klíč.
 */
import { StorageError } from '../data/db/database';
import { changeTest, readTestZip, runningAttempt, type TestServices } from './tests';

export type ZipServices = Pick<TestServices, 'content' | 'repository' | 'locks' | 'now'>;

export type ZipStatus =
  'waiting' | 'working' | 'saved' | 'replaced' | 'skipped' | 'failed' | 'not-run';

export interface ZipRow {
  name: string;
  status: ZipStatus;
  id?: string;
  title?: string;
  /** Důvody a poznámky pro uživatele. */
  notes: readonly string[];
}

export interface ReplaceQuestion {
  fileName: string;
  id: string;
  title: string;
  /** Soubor z tohoto výběru, který test se stejným ID právě nahrál. */
  sameAs: string | null;
  /** Kolik souborů ještě čeká po tomto. */
  remaining: number;
}

export interface ReplaceAnswer {
  action: 'replace' | 'skip';
  /** Stejně naložit se všemi dalšími shodami v tomto nahrávání. */
  all: boolean;
}

export interface ZipImportState {
  rows: readonly ZipRow[];
  running: boolean;
  /** Pořadí právě zpracovávaného souboru, od 1. */
  current: number;
  question: ReplaceQuestion | null;
  cancelled: boolean;
  /** V prohlížeči došlo místo a nahrávání se zastavilo. */
  full: boolean;
}

export const RUNNING_ATTEMPT_NOTE =
  'Test má rozpracovaný pokus, proto se nenahradil. Pokus odevzdejte nebo zahoďte a ZIP nahrajte znovu.';
const CANCELLED_NOTE = 'Nahrávání bylo zrušeno.';
const FULL_NOTE = 'Nahrávání se zastavilo, protože v prohlížeči došlo místo.';

const IDLE: ZipImportState = {
  rows: [],
  running: false,
  current: 0,
  question: null,
  cancelled: false,
  full: false,
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Nechá prohlížeč překreslit a zpracovat klepnutí; ověření ZIPu jinak běží v kuse. */
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

const warnBeforeLeaving = (event: Event) => event.preventDefault();

export class ZipImport {
  private state: ZipImportState = IDLE;
  private readonly listeners = new Set<() => void>();
  private reply: ((answer: ReplaceAnswer | null) => void) | null = null;

  constructor(private readonly services: ZipServices) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly getState = () => this.state;

  /** `null`, když nic nevybrali nebo už nahrávání běží. Jinak slib dokončení. */
  start(files: readonly File[], onSaved: () => Promise<unknown>): Promise<void> | null {
    if (this.state.running || files.length === 0) return null;
    // Pořadí z výběru i z přetažení je nahodilé; podle názvu je předvídatelné.
    const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, 'cs', { numeric: true }));
    this.set({
      ...IDLE,
      running: true,
      rows: sorted.map((file) => ({ name: file.name, status: 'waiting', notes: [] })),
    });
    return this.run(sorted, onSaved);
  }

  answer(answer: ReplaceAnswer): void {
    this.settle(answer);
  }

  /** Zbývající soubory se nezpracují. Právě probíhající zápis se dokončí. */
  cancel(): void {
    if (!this.state.running) return;
    this.set({ cancelled: true });
    this.settle(null);
  }

  /** Schová souhrn. */
  dismiss(): void {
    if (!this.state.running) this.set(IDLE);
  }

  private settle(answer: ReplaceAnswer | null) {
    const reply = this.reply;
    this.reply = null;
    if (!reply) return;
    this.set({ question: null });
    reply(answer);
  }

  private set(patch: Partial<ZipImportState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private setRow(index: number, patch: Partial<ZipRow>) {
    this.set({ rows: this.state.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  }

  private async run(files: readonly File[], onSaved: () => Promise<unknown>) {
    const page = typeof window === 'undefined' ? null : window;
    page?.addEventListener('beforeunload', warnBeforeLeaving);
    /** ID → soubor z tohoto výběru, který ho nahrál. */
    const uploaded = new Map<string, string>();
    let forAll: ReplaceAnswer['action'] | null = null;

    const one = async (file: File, index: number): Promise<Partial<ZipRow>> => {
      const { content, now } = this.services;
      const notRun = { status: 'not-run', notes: [CANCELLED_NOTE] } as const;
      const read = await readTestZip(file).catch(() => null);
      if (!read) return { status: 'failed', notes: ['Soubor se nepodařilo přečíst.'] };
      if (!read.ok) return { status: 'failed', notes: read.errors };
      if (this.state.cancelled) return notRun;

      const { id, title } = read.package.test;
      this.setRow(index, { id, title });
      const exists = await content.hasTest(id);
      const busy = async () => exists && (await runningAttempt(this.services, id)) !== null;
      const running = { status: 'skipped', notes: [RUNNING_ATTEMPT_NOTE] } as const;
      const sameAs = uploaded.get(id) ?? null;

      if (await busy()) return running;
      if (exists) {
        let action = forAll;
        if (!action) {
          const answer = await new Promise<ReplaceAnswer | null>((resolve) => {
            if (this.state.cancelled) return resolve(null);
            this.reply = resolve;
            const remaining = files.length - index - 1;
            this.set({ question: { fileName: file.name, id, title, sameAs, remaining } });
          });
          if (!answer) return notRun;
          if (answer.all) forAll = answer.action;
          action = answer.action;
        }
        if (action === 'skip')
          return {
            status: 'skipped',
            notes: [
              sameAs
                ? `Stejné ID má soubor ${sameAs} z tohoto výběru.`
                : 'Test se stejným ID už v prohlížeči je.',
            ],
          };
        // Během čekání na odpověď mohla jiná záložka pokus spustit.
        if (await busy()) return running;
      }
      if (this.state.cancelled) return notRun;

      await changeTest(this.services, id, () => content.saveTest(read.package, now()));
      uploaded.set(id, file.name);
      return {
        status: exists ? 'replaced' : 'saved',
        notes: sameAs ? [`Nahradil test ze souboru ${sameAs} z tohoto výběru.`] : [],
      };
    };

    try {
      for (let index = 0; index < files.length; index++) {
        if (this.state.cancelled) break;
        this.set({ current: index + 1 });
        this.setRow(index, { status: 'working' });
        await breathe();
        try {
          const result = await one(files[index]!, index);
          this.setRow(index, result);
          if (result.status === 'saved' || result.status === 'replaced') await onSaved();
        } catch (error) {
          this.setRow(index, { status: 'failed', notes: [message(error)] });
          if (error instanceof StorageError && error.code === 'quota') {
            this.set({ full: true });
            break;
          }
        }
      }
    } finally {
      page?.removeEventListener('beforeunload', warnBeforeLeaving);
      const note = this.state.full ? FULL_NOTE : CANCELLED_NOTE;
      this.set({
        running: false,
        question: null,
        rows: this.state.rows.map((r) =>
          r.status === 'waiting' || r.status === 'working'
            ? { ...r, status: 'not-run', notes: [note] }
            : r,
        ),
      });
    }
  }
}

const imports = new WeakMap<ZipServices, ZipImport>();

/** Jedno nahrávání na stránku: odchod z katalogu ho nepřeruší a souhrn na vás počká. */
export function zipImportFor(services: ZipServices): ZipImport {
  let found = imports.get(services);
  if (!found) imports.set(services, (found = new ZipImport(services)));
  return found;
}
