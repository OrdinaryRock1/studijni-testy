import { Link, Outlet, useMatch } from 'react-router-dom';
import { useFocusRescue } from '../../hooks/useFocusRescue';
import { cn } from '../../lib/cn';
import { MainNav } from './MainNav';
import { StorageNotice } from './StorageNotice';
import { ThemeSwitcher } from './ThemeSwitcher';

export function AppLayout() {
  // Spodní lišta by na mobilu zakrývala odpovědi rozpracovaného pokusu.
  const inAttempt = useMatch('/pokus/:attemptId') !== null;
  useFocusRescue();
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#obsah"
        // Adresa za „#“ patří routeru, proto se jen přesune fokus.
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('obsah')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary"
      >
        Přeskočit na obsah
      </a>

      <header className="border-b border-border bg-surface">
        <div
          className={cn(
            'mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 sm:px-6',
            inAttempt ? 'py-2 md:py-4' : 'py-4',
          )}
        >
          <div>
            <p
              className={cn(
                'font-bold tracking-tight sm:text-3xl',
                inAttempt ? 'text-base' : 'text-2xl',
              )}
            >
              Studijní testy
            </p>
            <p className={cn('text-xs text-muted', inAttempt && 'max-md:hidden')}>
              Procvičování jen ve vašem prohlížeči
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <MainNav variant="top" />
            {inAttempt && (
              <Link
                to="/test"
                className="text-sm font-semibold text-accent-text underline md:hidden"
              >
                Opustit obrazovku
              </Link>
            )}
            <div className={cn(inAttempt && 'max-md:hidden')}>
              <ThemeSwitcher />
            </div>
          </div>
        </div>
      </header>

      <main id="obsah" tabIndex={-1} className="flex-1 focus-visible:-outline-offset-3">
        <Outlet />
      </main>

      {!inAttempt && <StorageNotice />}

      {!inAttempt && <MainNav variant="bottom" />}
    </div>
  );
}
