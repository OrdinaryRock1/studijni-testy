import { useCallback, useEffect, useRef, useState } from 'react';
import { useServices } from '../app/services-context';
import type { NewImage } from '../data/db/drafts';
import type { Draft, DraftFile } from '../domain/draft';
import { draftLockName, holdLock, UnsavedError } from '../services/locks';

export type SaveState = { status: 'saved' | 'saving' } | { status: 'error'; message: string };

const DELAY = 400;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Jeden rozepsaný test: načtení, průběžné ukládání a zámek, aby ho upravovala jen jedna záložka.
 * Zápisy jdou za sebou a vždy ukládají poslední stav.
 */
export function useDraft(id: string) {
  const { drafts, locks, now } = useServices();
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [save, setSave] = useState<SaveState>({ status: 'saved' });
  const latest = useRef<Draft | null>(null);
  const dirty = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** Uloží poslední stav; `false` = nepovedlo se. */
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    const job = queue.current.then(async () => {
      if (!dirty.current || !latest.current) return true;
      dirty.current = false;
      try {
        if (!(await drafts.save(latest.current))) {
          setStatus('missing');
          return false;
        }
        if (!dirty.current) setSave({ status: 'saved' });
        return true;
      } catch (error) {
        dirty.current = true;
        setSave({ status: 'error', message: message(error) });
        return false;
      }
    });
    queue.current = job;
    return job;
  }, [drafts]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      drafts.get(id).then(
        (found) => {
          if (cancelled) return;
          latest.current = found;
          setDraft(found);
          setStatus(found ? 'ready' : 'missing');
        },
        () => !cancelled && setStatus('failed'),
      );
    };
    const release = locks
      ? holdLock(locks, draftLockName(id), load, () => setStatus('failed'))
      : (load(), () => {});
    const hide = () => void flush();
    window.addEventListener('pagehide', hide);
    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', hide);
      // Zámek se pustí, až je rozepsaný stav uložený.
      release(
        flush().then(() => {
          if (dirty.current) throw new UnsavedError();
        }),
      );
    };
  }, [id, drafts, locks, flush]);

  const update = useCallback(
    (change: (draft: Draft) => Draft) => {
      if (!latest.current) return;
      latest.current = { ...change(latest.current), updatedAt: now() };
      dirty.current = true;
      setDraft(latest.current);
      setSave({ status: 'saving' });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), DELAY);
    },
    [flush, now],
  );

  /** Přidá obrázky; když se nevejdou, koncept zůstane, jak byl, a vyhodí se chyba. */
  const addImages = useCallback(
    (files: DraftFile[], images: NewImage[]): Promise<void> => {
      const job = queue.current.then(async () => {
        const current = latest.current;
        if (!current) return;
        if (!(await drafts.save({ ...current, files: [...current.files, ...files] }, images))) {
          setStatus('missing');
          return;
        }
        const after = latest.current!;
        latest.current = { ...after, files: [...after.files, ...files], updatedAt: now() };
        dirty.current = true;
        setDraft(latest.current);
      });
      queue.current = job.catch(() => {});
      return job.then(() => void flush());
    },
    [drafts, flush, now],
  );

  return { status, draft, save, update, addImages, flush };
}
