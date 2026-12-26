import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { Button, Dialog, type ButtonVariant } from '../../components/ui';
import {
  createAttempt,
  settleExpired,
  startProblem,
  type Attempt,
  type AttemptMode,
  type StartProblem,
} from '../../domain/attempt';
import type { TestDefinition, TestSection } from '../../domain/testDefinition';
import { formatTimeLimit } from '../../lib/format';

const PROBLEMS: Record<StartProblem, string> = {
  unverified: 'Test není ověřený, a proto nejde spustit.',
  'no-questions': 'Test nemá otázky.',
  'unknown-section': 'Oddíl v testu není.',
  'time-limit-unverified': 'Časový limit není ověřený. Oddíl jde jen procvičovat bez limitu.',
};

/** Spustí pokus po potvrzení. Běží-li už stejný, pokračuje v něm. */
export function StartButton({
  test,
  mode,
  section,
  attempts,
  label,
  variant,
  showSection = false,
}: {
  test: TestDefinition;
  mode: AttemptMode;
  section?: TestSection;
  /** Rozpracované pokusy tohoto testu. */
  attempts: readonly Attempt[];
  label: string;
  variant?: ButtonVariant;
  /** Název oddílu ukáže i na tlačítku. */
  showSection?: boolean;
}) {
  const { repository, locks, now } = useServices();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = startProblem(test, mode, section?.id ?? null);
  const name = section ? `${label}: ${section.title}` : label;
  const text = showSection ? name : label;

  if (problem)
    return (
      <Button disabled title={PROBLEMS[problem]} aria-label={name}>
        {text}
      </Button>
    );

  const running = attempts.find(
    (a) =>
      a.mode === mode &&
      a.testContentVersion === test.contentVersion &&
      (!section || a.sections[0]?.sectionId === section.id),
  );

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!locks)
        throw new Error(
          'Prohlížeč neumí zajistit, aby byl pokus otevřený jen v jedné záložce (Web Locks). Otevřete aplikaci přes HTTPS nebo localhost.',
        );
      const attempt = await repository.createAttempt(
        createAttempt(test, {
          id: crypto.randomUUID(),
          mode,
          sectionId: section?.id ?? null,
          now: now(),
        }),
      );
      await navigate(`/pokus/${attempt.id}`);
    } catch (cause) {
      setBusy(false);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const onClick = () => {
    const current = running && settleExpired(running, now());
    if (current?.status === 'in_progress') void navigate(`/pokus/${current.id}`);
    else setOpen(true);
  };

  const sections = section ? [section] : [...test.sections].sort((a, b) => a.order - b.order);
  return (
    <>
      <Button variant={variant} aria-label={name} onClick={onClick}>
        {running ? `Pokračovat${showSection && section ? `: ${section.title}` : ''}` : text}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={name}
        actions={
          <>
            <Button onClick={() => setOpen(false)}>Zrušit</Button>
            <Button variant="primary" disabled={busy} onClick={() => void start()}>
              {mode === 'untimed_practice' ? 'Začít' : 'Spustit čas'}
            </Button>
          </>
        }
      >
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {sections.map((s) => (
            <li key={s.id}>
              {s.title}:{' '}
              {mode === 'untimed_practice' ? 'bez limitu' : formatTimeLimit(s.timeLimitSeconds)}
            </li>
          ))}
        </ul>
        {mode !== 'untimed_practice' && (
          <p className="mt-3">
            Čas prvního oddílu začne běžet hned a poběží i po zavření stránky.
            {mode === 'full_test' &&
              ' Další oddíl spustíte sami. Zbylý čas se nepřevádí a k ukončenému oddílu se nelze vrátit.'}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 font-semibold text-danger">
            Pokus se nepodařilo spustit. {error}
          </p>
        )}
      </Dialog>
    </>
  );
}
