import { useState } from 'react';
import { PageContainer } from '../../components/layout/PageContainer';
import { ThemeSwitcher } from '../../components/layout/ThemeSwitcher';
import { Panel } from '../../components/ui';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useTheme } from '../../hooks/useTheme';
import { BackupPanel } from '../backup/BackupPanel';
import { ResetPanel } from '../history/ResetPanel';

export function SettingsPage() {
  usePageTitle('Nastavení');
  const { saveError } = useTheme();
  // Po resetu se panel zálohy načte znovu.
  const [round, setRound] = useState(0);
  return (
    <PageContainer title="Nastavení">
      <Panel title="Vzhled">
        <p className="mb-3 text-sm text-muted">
          Výchozí je světlý režim. Volba „Systém“ následuje nastavení operačního systému.
        </p>
        <ThemeSwitcher />
        {saveError && (
          <p role="alert" className="mt-3 text-sm font-semibold text-danger">
            {saveError}
          </p>
        )}
      </Panel>
      <p className="text-sm text-muted">
        Pokusy, odpovědi a nastavení se ukládají jen v tomto prohlížeči (IndexedDB). Žádná data se
        neodesílají.
      </p>
      <BackupPanel key={round} />
      <ResetPanel onDone={() => setRound((n) => n + 1)} />
    </PageContainer>
  );
}
