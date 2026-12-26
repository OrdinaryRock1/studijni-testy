import { NavLink } from 'react-router-dom';
import { cn } from '../../lib/cn';

export const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/katalog', label: 'Katalog', end: false },
  { to: '/test', label: 'Test', end: false },
  { to: '/procvicovani', label: 'Procvičit', end: false },
  { to: '/vysledky', label: 'Výsledky', end: false },
  { to: '/nastaveni', label: 'Nastavení', end: false },
] as const;

/** Desktop: horizontální nabídka v hlavičce. Mobil: spodní lišta v dosahu palce. */
export function MainNav({ variant }: { variant: 'top' | 'bottom' }) {
  const bottom = variant === 'bottom';
  return (
    <nav
      aria-label={bottom ? 'Hlavní navigace (mobil)' : 'Hlavní navigace'}
      className={cn(
        bottom
          ? 'fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface md:hidden'
          : 'hidden md:block',
      )}
    >
      <ul className={cn('flex', bottom ? 'justify-around' : 'gap-1')}>
        {NAV_ITEMS.map((item) => (
          <li key={item.to} className={cn(bottom && 'min-w-0 flex-1')}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex min-h-11 items-center justify-center text-sm font-semibold',
                  bottom ? 'h-14 px-0.5 text-[0.6875rem]' : 'rounded-lg px-3',
                  isActive
                    ? 'bg-primary text-on-primary'
                    : 'text-muted hover:bg-surface-muted hover:text-fg',
                )
              }
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
