import { Link } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import { Panel } from '../../components/ui';
import type { Attempt } from '../../domain/attempt';
import { usePageTitle } from '../../hooks/usePageTitle';
import { AttemptsPanel } from './AttemptsPanel';

const running = (a: Attempt) => a.status === 'in_progress';

export function TestPage() {
  usePageTitle('Test');
  return (
    <PageContainer title="Testovací prostředí">
      <Panel title="Rozpracované pokusy">
        <AttemptsPanel
          filter={running}
          empty="Žádný rozpracovaný pokus"
          description="Nový pokus spustíte v detailu testu."
        />
      </Panel>
      <p>
        <Link to="/katalog" className="font-semibold text-accent-text underline">
          Vybrat test v katalogu
        </Link>
      </p>
    </PageContainer>
  );
}
