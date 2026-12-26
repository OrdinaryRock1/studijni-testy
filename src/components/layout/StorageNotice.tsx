import { Link } from 'react-router-dom';

/** Kde data jsou a co smí uživatel nahrávat. */
export function StorageNotice() {
  // Spodní odsazení: na mobilu by text jinak zakryla spodní lišta.
  return (
    <footer className="mx-auto w-full max-w-7xl px-4 pt-4 pb-24 text-xs text-muted sm:px-6 md:pb-4">
      <p>
        Testy i výsledky jsou uložené jen v tomto prohlížeči a nikam se neodesílají. Vymazáním dat
        webu zmizí, proto si je zálohujte: každý test exportem do ZIPu, výsledky v{' '}
        <Link to="/nastaveni" className="font-semibold text-accent-text underline">
          Nastavení
        </Link>
        .
      </p>
      <p>Nahrávejte jen materiály, které smíte používat.</p>
    </footer>
  );
}
