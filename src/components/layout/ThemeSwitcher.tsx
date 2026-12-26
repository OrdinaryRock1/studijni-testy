import { useId } from 'react';
import { useTheme } from '../../hooks/useTheme';
import type { ThemePreference } from '../../lib/theme';

const OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: 'light', label: 'Světlý' },
  { value: 'dark', label: 'Tmavý' },
  { value: 'system', label: 'Systém' },
];

/** Přepínač světlý / tmavý / systémový. Nativní radio prvky dávají klávesnici zdarma. */
export function ThemeSwitcher() {
  const { preference, setPreference } = useTheme();
  const name = useId();

  return (
    <fieldset className="inline-flex rounded-lg border border-border bg-surface p-0.5">
      <legend className="sr-only">Vzhled aplikace</legend>
      {OPTIONS.map((option) => (
        <label
          key={option.value}
          className="relative cursor-pointer rounded-md px-3 py-2 text-sm font-semibold text-muted has-[:checked]:bg-primary has-[:checked]:text-on-primary has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={preference === option.value}
            onChange={() => setPreference(option.value)}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
