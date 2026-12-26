import { useEffect, useState, useSyncExternalStore } from 'react';
import { useServices } from '../app/services-context';
import { ExamSession } from '../services/examSession';

const TICK_MS = 250;

/** Otevře pokus po dobu zobrazení komponenty. Komponenta musí mít `key` podle id pokusu. */
export function useExamSession(attemptId: string) {
  const services = useServices();
  const [session] = useState(() => new ExamSession(attemptId, services));
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);

  useEffect(() => {
    session.open();
    const tick = () => session.tick();
    // Interval se na pozadí a při uspání zpomalí nebo zastaví, proto i události návratu.
    const timer = setInterval(tick, TICK_MS);
    const onUnload = (event: BeforeUnloadEvent) => {
      if (session.hasUnsaved()) event.preventDefault();
    };
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('pageshow', tick);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
      window.removeEventListener('pageshow', tick);
      window.removeEventListener('beforeunload', onUnload);
      session.dispose();
    };
  }, [session]);

  return { session, snapshot };
}
