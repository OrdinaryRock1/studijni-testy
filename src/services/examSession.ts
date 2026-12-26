import {
  activeSection,
  emptyResponse,
  isExpired,
  shownSeconds,
  responseProblem,
  withAnswer,
  type Attempt,
  type QuestionResponse,
} from '../domain/attempt';
import type { OptionLabel } from '../domain/testDefinition';
import { ResponseRejectedError, type Repository } from '../data/db/repository';
import { CLOCK_TOLERANCE_MS } from '../lib/clock';
import {
  attemptLockName,
  holdLock,
  ownFinishing,
  SAVING_NOTICE_MS,
  UnsavedError,
  type LockApi,
} from './locks';

export interface ExamServices {
  repository: Repository;
  /** `null` = prohlížeč Web Locks nemá (např. stránka mimo HTTPS). */
  locks: LockApi | null;
  now: () => number;
  /** Systémové hodiny se rozešly s monotónními (viz `lib/clock`). */
  clockShifted?: () => boolean;
  /** Je záložka aktivní? Testy ho nahradí. */
  isVisible?: () => boolean;
}

/** Delší mezera mezi dvěma vzorky znamená uspání nebo zmrazenou záložku: nepočítá se. */
export const TIMING_MAX_GAP_MS = 2000;
const TIMING_FLUSH_MS = 5000;

export type SaveState = 'saved' | 'saving' | 'error';

export interface ExamSnapshot {
  /** `finishing` = tahle záložka po odchodu z pokusu ještě zapisuje. */
  phase: 'loading' | 'finishing' | 'other-tab' | 'ready' | 'missing' | 'failed';
  /** Důvod u `failed`. */
  message: string | null;
  attempt: Attempt | null;
  responses: ReadonlyMap<string, QuestionResponse>;
  save: SaveState;
  saveError: string | null;
  /** Probíhá spuštění nebo ukončení oddílu. */
  busy: boolean;
  /** Čas poslední kontroly; obnovuje se, když se změní zobrazená vteřina. */
  now: number;
  /** Během otevřené stránky se posunuly systémové hodiny. */
  clockShifted: boolean;
}

const RETRY_MS = 5000;
/** Po této době bez zámku se oznámí, že pokus drží jiná záložka. */
const OTHER_TAB_MS = 400;

const LOST_MESSAGE =
  'Před odchodem z pokusu se nepodařilo uložit poslední změnu. Zkontrolujte odpovědi.';

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Jeden otevřený pokus v jedné záložce. Všechny zápisy jdou jednou frontou, takže ukončení oddílu
 * nikdy nepředběhne uložení odpovědi. Nezapsaná odpověď zůstává v paměti, na obrazovce i ve stavu
 * „neuloženo“, dokud zápis neprojde; ukončení oddílu ji uloží ve stejné transakci.
 */
export class ExamSession {
  private snapshot: ExamSnapshot = {
    phase: 'loading',
    message: null,
    attempt: null,
    responses: new Map(),
    save: 'saved',
    saveError: null,
    busy: false,
    now: 0,
    clockShifted: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly unsaved = new Map<string, QuestionResponse>();
  private queue: Promise<void> = Promise.resolve();
  private releaseLock: ReturnType<typeof holdLock> | null = null;
  /** Zámek pokusu teď drží tahle relace. */
  private holding = false;
  private otherTabTimer: ReturnType<typeof setTimeout> | undefined;
  private finishingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Zápis odpovědi nebo oddílu selhal a od té doby se nic neuložilo. */
  private writeFailed = false;
  private disposed = false;
  /** Mění se při každém otevření a zavření; načtení ze starého otevření se zahodí. */
  private generation = 0;
  private expiring = false;
  private nextRetryAt = 0;
  /* Čas na otázku: která je zobrazená, od kdy se počítá a co ještě není zapsané. */
  private shown: string | null = null;
  private countingSince: number | null = null;
  private readonly times = new Map<string, number>();
  private unwritten = 0;

  constructor(
    private readonly attemptId: string,
    private readonly services: ExamServices,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = () => this.snapshot;

  private set(patch: Partial<ExamSnapshot>) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Získá zámek a načte pokus; termín, který mezitím uplynul, se hned uzavře. */
  open() {
    this.disposed = false;
    const generation = ++this.generation;
    this.holding = false;
    this.set({ phase: 'loading', message: null });
    if (!this.services.locks) {
      this.set({
        phase: 'failed',
        message:
          'Prohlížeč neumí zajistit, aby byl pokus otevřený jen v jedné záložce (Web Locks). Otevřete aplikaci přes HTTPS nebo localhost v aktuálním prohlížeči.',
      });
      return;
    }
    const locks = this.services.locks;
    const name = attemptLockName(this.attemptId);
    // Po rychlém návratu může zámek ještě držet tahle záložka, dokud nedopíše.
    const own = ownFinishing(locks, name);
    const lost = own
      ? own.then(
          () => false,
          (error: unknown) => error instanceof UnsavedError,
        )
      : Promise.resolve(false);
    // Žádost o zámek už skončila: zámek je náš, nebo selhala. Pak se na nic nečeká.
    let settled = false;
    const settle = () => {
      settled = true;
      clearTimeout(this.otherTabTimer);
      clearTimeout(this.finishingTimer);
    };
    const watchOtherTab = () => {
      this.otherTabTimer = setTimeout(() => {
        if (generation === this.generation && !settled) this.set({ phase: 'other-tab' });
      }, OTHER_TAB_MS);
    };
    if (own) {
      this.finishingTimer = setTimeout(() => {
        if (generation === this.generation && !settled) this.set({ phase: 'finishing' });
      }, SAVING_NOTICE_MS);
      void lost.then(() => {
        if (generation !== this.generation || settled) return;
        clearTimeout(this.finishingTimer);
        watchOtherTab();
      });
    } else watchOtherTab();
    this.releaseLock = holdLock(
      locks,
      name,
      () => {
        if (generation !== this.generation) return;
        settle();
        this.holding = true;
        if (this.snapshot.phase === 'other-tab') this.set({ phase: 'loading' });
        void lost.then((failed) => {
          if (generation === this.generation) void this.load(failed);
        });
      },
      (error) => {
        if (generation !== this.generation) return;
        settle();
        this.holding = false;
        this.set({ phase: 'failed', message: text(error) });
      },
    );
  }

  /** Opakuje načtení po chybě. Když zámek nedržíme, musí se nejdřív získat znovu. */
  reload() {
    if (this.services.locks && !this.holding) {
      this.releaseLock?.();
      this.releaseLock = null;
      this.open();
      return;
    }
    this.set({ phase: 'loading', message: null });
    void this.load();
  }

  private load(lost = false) {
    const generation = this.generation;
    // Bez zámku se pokus nesmí otevřít; prohlížeč bez Web Locks žádný nemá.
    const stale = () =>
      generation !== this.generation || (this.services.locks !== null && !this.holding);
    return this.enqueue(async () => {
      if (stale()) return;
      try {
        const { repository, now } = this.services;
        const loaded = await repository.loadAttempt(this.attemptId);
        if (!loaded) {
          this.set({ phase: 'missing' });
          return;
        }
        const s = activeSection(loaded.attempt);
        const attempt =
          s && isExpired(s, now())
            ? await repository.settleExpired(this.attemptId, now())
            : loaded.attempt;
        if (stale()) return;
        this.set({
          phase: 'ready',
          attempt,
          responses: loaded.responses,
          now: now(),
          ...(lost && { save: 'error', saveError: LOST_MESSAGE }),
        });
      } catch (error) {
        this.set({ phase: 'failed', message: text(error) });
      }
    });
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(job);
    return this.queue;
  }

  hasUnsaved = () => this.unsaved.size > 0;

  /* ---------------------------- odpovědi ---------------------------- */

  private change(
    questionId: string,
    update: (r: QuestionResponse, now: number) => QuestionResponse,
  ) {
    const { attempt, responses, phase, busy } = this.snapshot;
    const section = attempt && activeSection(attempt);
    if (phase !== 'ready' || !attempt || !section || busy) return;
    const now = this.services.now();
    const before =
      responses.get(questionId) ?? emptyResponse(attempt.id, section.sectionId, questionId);
    const next = update(before, now);
    if (responseProblem(attempt, next) !== null) {
      this.tick();
      return;
    }
    this.unsaved.set(questionId, next);
    this.set({ responses: new Map(responses).set(questionId, next), save: 'saving' });
    void this.enqueue(() => this.flush());
  }

  /** Vybere možnost, nebo ji zruší (`null`). */
  answer(questionId: string, groupId: string, label: OptionLabel | null) {
    this.change(questionId, (r, now) => withAnswer(r, groupId, label, now));
  }

  clearAnswer(questionId: string) {
    this.change(questionId, (r, now) => ({ ...r, answers: {}, updatedAt: now }));
  }

  toggleMark(questionId: string) {
    this.change(questionId, (r, now) => ({
      ...r,
      markedForReview: !r.markedForReview,
      updatedAt: now,
    }));
  }

  private async flush() {
    for (const [questionId, response] of [...this.unsaved]) {
      try {
        await this.services.repository.saveResponse(response);
        // Mezitím mohla přijít novější odpověď na tutéž otázku.
        if (this.unsaved.get(questionId) === response) this.unsaved.delete(questionId);
      } catch (error) {
        if (error instanceof ResponseRejectedError) {
          // Oddíl mezitím skončil jinde: opakování nepomůže, ukáže se skutečně uložený stav.
          this.unsaved.clear();
          await this.refresh();
          this.set({ save: 'error', saveError: `Poslední odpověď se neuložila. ${text(error)}` });
          return;
        }
        this.writeFailed = true;
        this.nextRetryAt = this.services.now() + RETRY_MS;
        this.set({ save: 'error', saveError: text(error) });
        return;
      }
    }
    if (this.unsaved.size > 0) return;
    this.writeFailed = false;
    this.set({ save: 'saved', saveError: null });
  }

  private async refresh() {
    try {
      const loaded = await this.services.repository.loadAttempt(this.attemptId);
      if (loaded) this.set(loaded);
    } catch {
      // původní chyba už je zobrazená
    }
  }

  /** Zkusí znovu zapsat neuložené odpovědi. */
  retry() {
    if (this.unsaved.size === 0) return;
    this.set({ save: 'saving' });
    void this.enqueue(() => this.flush());
  }

  /* ------------------------------ čas na otázku ------------------------------ */

  /** Obrazovka hlásí zobrazenou otázku; `null` = žádná. */
  show(questionId: string | null) {
    if (questionId === this.shown) return;
    this.sample();
    this.shown = questionId;
    this.countingSince = null;
    this.sample();
    this.flushTimings();
  }

  /**
   * Přičte dobu od minulého vzorku, pokud tehdy byla otázka zobrazená v aktivní záložce, a
   * rozhodne, jestli se počítá dál. Volá se často a při každé změně viditelnosti.
   */
  private sample() {
    const { attempt, phase } = this.snapshot;
    const section = attempt && activeSection(attempt);
    const now = this.services.now();
    if (this.countingSince !== null && this.shown !== null) {
      const end = Math.min(now, section?.deadlineAt ?? now);
      const delta = end - this.countingSince;
      if (delta > 0 && delta <= TIMING_MAX_GAP_MS) {
        this.times.set(this.shown, (this.times.get(this.shown) ?? 0) + delta);
        this.unwritten += delta;
      }
    }
    const visible = this.services.isVisible?.() ?? document.visibilityState === 'visible';
    const counting =
      visible &&
      phase === 'ready' &&
      attempt?.measured === true &&
      section !== null &&
      !isExpired(section!, now) &&
      this.shown !== null;
    this.countingSince = counting ? now : null;
    if (!visible) this.flushTimings();
  }

  /** Zápis času je vedlejší: chyba neoznačí odpovědi za neuložené a zkusí se příště. */
  private flushTimings() {
    if (this.times.size) void this.enqueue(() => this.writeTimings());
  }

  private async writeTimings() {
    if (this.times.size === 0) return;
    const batch = new Map(this.times);
    this.times.clear();
    this.unwritten = 0;
    try {
      await this.services.repository.addTimings(this.attemptId, batch);
    } catch (error) {
      for (const [id, ms] of batch) this.times.set(id, (this.times.get(id) ?? 0) + ms);
      console.warn('Čas na otázku se nepodařilo uložit.', text(error));
    }
  }

  /* ------------------------------ oddíly ------------------------------ */

  /** Spustí čekající oddíl (jen na pokyn uživatele). */
  startNextSection() {
    return this.move((now) => this.services.repository.startNextSection(this.attemptId, now));
  }

  /** Ukončí běžící oddíl; u posledního tím odevzdá pokus. */
  closeSection() {
    const { attempt } = this.snapshot;
    const section = attempt && activeSection(attempt);
    if (!section) return Promise.resolve();
    this.sample();
    return this.move(async (now) => {
      // Dokud pokus běží: po odevzdání se už čas nezapisuje.
      await this.writeTimings();
      const pending = [...this.unsaved.values()];
      const next = await this.services.repository.closeSection(
        this.attemptId,
        section.sectionId,
        now,
        pending,
      );
      for (const r of pending)
        if (this.unsaved.get(r.questionId) === r) this.unsaved.delete(r.questionId);
      return next;
    });
  }

  /** Zahodí pokus bez odevzdání. */
  abandon() {
    return this.move((now) => this.services.repository.abandonAttempt(this.attemptId, now));
  }

  private move(action: (now: number) => Promise<Attempt>): Promise<void> {
    if (this.snapshot.busy || this.snapshot.phase !== 'ready') return Promise.resolve();
    const now = this.services.now();
    this.set({ busy: true });
    return this.enqueue(async () => {
      try {
        const attempt = await action(now);
        this.set({
          attempt,
          busy: false,
          save: 'saved',
          saveError: null,
          now: this.services.now(),
        });
      } catch (error) {
        this.writeFailed = true;
        this.nextRetryAt = this.services.now() + RETRY_MS;
        this.set({ busy: false, save: 'error', saveError: text(error) });
      }
    });
  }

  /**
   * Zkontroluje termín a neuložené odpovědi. Volá se často (interval, návrat na záložku, probuzení
   * zařízení); rozhoduje jen porovnání skutečného času s termínem.
   */
  tick() {
    this.sample();
    if (this.unwritten >= TIMING_FLUSH_MS) this.flushTimings();
    const { attempt, phase, busy, save } = this.snapshot;
    if (phase !== 'ready' || !attempt || busy) return;
    const now = this.services.now();
    // Po obnovení stránky monotónní kotva chybí; čas před začátkem oddílu prozradí posun zpět.
    const started = activeSection(attempt)?.startedAt ?? null;
    // Jen u rozpracovaného pokusu: starší dokončené pokusy s dnešním posunem nesouvisejí.
    if (
      attempt.status === 'in_progress' &&
      !this.snapshot.clockShifted &&
      (this.services.clockShifted?.() || (started !== null && now < started - CLOCK_TOLERANCE_MS))
    )
      this.set({ clockShifted: true });
    const waitRetry = save === 'error' && now < this.nextRetryAt;
    const section = activeSection(attempt);
    if (section && shownSeconds(section, now) !== shownSeconds(section, this.snapshot.now))
      this.set({ now });
    if (section && isExpired(section, now)) {
      if (this.expiring || waitRetry) return;
      this.expiring = true;
      void this.closeSection().finally(() => {
        this.expiring = false;
      });
    } else if (save === 'error' && !waitRetry) this.retry();
  }

  /** Zámek se uvolní až po dopsání rozpracovaných zápisů. */
  dispose() {
    this.sample();
    this.countingSince = null;
    this.shown = null;
    this.flushTimings();
    this.disposed = true;
    this.generation++;
    this.holding = false;
    clearTimeout(this.otherTabTimer);
    clearTimeout(this.finishingTimer);
    const release = this.releaseLock;
    this.releaseLock = null;
    // Jen zápisy, které ještě běží: po chybě před odchodem už uživatel rozhodl sám. Čas na otázku
    // je vedlejší, jeho selhání mazání nezastaví.
    this.writeFailed = false;
    release?.(
      this.queue.then(() => {
        if (this.writeFailed) throw new UnsavedError();
      }),
    );
  }
}
