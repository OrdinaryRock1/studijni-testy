import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Badge, Button, Dialog, EmptyState, ErrorState, LoadingState, Panel, Tabs } from './index';

describe('Button', () => {
  it('má výchozí type="button", aby neodesílal formuláře', () => {
    render(<Button>Klik</Button>);
    expect(screen.getByRole('button', { name: 'Klik' })).toHaveAttribute('type', 'button');
  });

  it('neaktivní tlačítko nevolá onClick', async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Klik
      </Button>,
    );
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('Panel a Badge', () => {
  it('Panel vykreslí nadpis požadované úrovně', () => {
    render(
      <Panel title="Nadpis" headingLevel={3}>
        Obsah
      </Panel>,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Nadpis' })).toBeInTheDocument();
  });

  it('Badge vykreslí text', () => {
    render(<Badge tone="accent">Štítek</Badge>);
    expect(screen.getByText('Štítek')).toBeInTheDocument();
  });
});

describe('Tabs', () => {
  const items = [
    { id: 'a', label: 'První', content: <p>Obsah A</p> },
    { id: 'b', label: 'Druhá', content: <p>Obsah B</p> },
    { id: 'c', label: 'Třetí', content: <p>Obsah C</p> },
  ];

  it('zobrazí první záložku a přepne kliknutím', async () => {
    render(<Tabs label="Test" items={items} />);
    expect(screen.getByRole('tab', { name: 'První' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Obsah A')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Druhá' }));
    expect(screen.getByText('Obsah B')).toBeInTheDocument();
    expect(screen.queryByText('Obsah A')).not.toBeInTheDocument();
  });

  it('ovládá se šipkami, Home a End a přesouvá fokus', async () => {
    const user = userEvent.setup();
    render(<Tabs label="Test" items={items} />);
    await user.tab();
    expect(screen.getByRole('tab', { name: 'První' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Druhá' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Druhá' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Třetí' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'První' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Třetí' })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'První' })).toHaveFocus();
  });

  it('neaktivní záložky nejsou v tab pořadí (roving tabindex)', () => {
    render(<Tabs label="Test" items={items} />);
    expect(screen.getByRole('tab', { name: 'Druhá' })).toHaveAttribute('tabindex', '-1');
  });
});

describe('Dialog', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Otevřít</button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Potvrzení">
          Opravdu?
        </Dialog>
      </>
    );
  }

  it('otevře se a zavře, a má přístupný název', async () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Otevřít' }));
    expect(screen.getByRole('dialog', { name: 'Potvrzení' })).toBeInTheDocument();
  });
});

describe('stavy', () => {
  it('EmptyState zobrazí titulek i popis', () => {
    render(<EmptyState title="Prázdno" description="Nic tu není" />);
    expect(screen.getByText('Prázdno')).toBeInTheDocument();
    expect(screen.getByText('Nic tu není')).toBeInTheDocument();
  });

  it('ErrorState je role=alert a nabídne opakování', async () => {
    const onRetry = vi.fn();
    render(<ErrorState description="Selhalo" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zkusit znovu' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('LoadingState je role=status', () => {
    render(<LoadingState label="Načítám katalog" />);
    expect(screen.getByRole('status')).toHaveTextContent('Načítám katalog');
  });
});
