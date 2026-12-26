import { useCallback, useRef, useState } from 'react';
import { SAVING_NOTICE_MS, type OnWait } from '../services/locks';

/** `waiting` se zapne, až čekání na vlastní zápis trvá déle než chvíli. */
export function useWaitNotice() {
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onWait = useCallback<OnWait>((own) => {
    clearTimeout(timer.current);
    if (own) timer.current = setTimeout(() => setWaiting(true), SAVING_NOTICE_MS);
    else setWaiting(false);
  }, []);
  return { waiting, onWait };
}

/** Jedno mazání naráz: dokud běží (`busy`), další spuštění se ignoruje. */
export function useDeletion() {
  const { waiting, onWait } = useWaitNotice();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = useCallback(
    async (job: (onWait: OnWait) => Promise<unknown>) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        await job(onWait);
      } finally {
        running.current = false;
        setBusy(false);
        onWait(false);
      }
    },
    [onWait],
  );
  return { busy, waiting, run };
}
