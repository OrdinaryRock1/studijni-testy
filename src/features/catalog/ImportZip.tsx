import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useServices } from '../../app/services-context';
import { Button, Dialog } from '../../components/ui';
import type { TestPackage } from '../../domain/testPackage';
import { useCatalog } from '../../hooks/useCatalog';
import { changeTest, readTestZip, runningAttempt } from '../../services/tests';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

type State =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'confirm'; pkg: TestPackage; running: boolean }
  | { status: 'saved'; id: string; title: string }
  | { status: 'error'; errors: string[] };

/** Nahrání testu ze ZIPu. Dokud neprojde celá kontrola, nic se neuloží. */
export function ImportZip() {
  const services = useServices();
  const { reload } = useCatalog();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ status: 'idle' });

  const save = async (pkg: TestPackage) => {
    setState({ status: 'busy' });
    try {
      await changeTest(services, pkg.test.id, () => services.content.saveTest(pkg, services.now()));
      await reload();
      setState({ status: 'saved', id: pkg.test.id, title: pkg.test.title });
    } catch (error) {
      setState({ status: 'error', errors: [text(error)] });
    }
  };

  const open = async (file: File) => {
    setState({ status: 'busy' });
    try {
      const result = await readTestZip(file);
      if (!result.ok) return setState({ status: 'error', errors: result.errors });
      const { id } = result.package.test;
      if (!(await services.content.hasTest(id))) return save(result.package);
      const running = (await runningAttempt(services, id)) !== null;
      setState({ status: 'confirm', pkg: result.package, running });
    } catch (error) {
      setState({ status: 'error', errors: [text(error)] });
    }
  };

  return (
    <>
      <Button disabled={state.status === 'busy'} onClick={() => input.current?.click()}>
        Nahrát ZIP
      </Button>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        aria-label="Soubor ZIP s testem"
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void open(file);
        }}
      />
      <div className="basis-full" aria-live="polite">
        {state.status === 'busy' && <p className="text-sm text-muted">Ověřuji a ukládám ZIP…</p>}
        {state.status === 'saved' && (
          <p role="status" className="text-sm font-semibold">
            Test „{state.title}“ je uložený.{' '}
            <Link to={`/katalog/${state.id}`} className="text-accent-text underline">
              Otevřít test
            </Link>
          </p>
        )}
        {state.status === 'error' && (
          <div role="alert" className="text-sm font-semibold text-danger">
            <p>ZIP se nenahrál, nic se neuložilo.</p>
            <ul className="list-disc pl-5">
              {state.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <Dialog
        open={state.status === 'confirm'}
        onClose={() => setState({ status: 'idle' })}
        title="Nahradit uložený test?"
        actions={
          <>
            <Button onClick={() => setState({ status: 'idle' })}>Ponechat stávající</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (state.status === 'confirm') void save(state.pkg);
              }}
            >
              Nahradit
            </Button>
          </>
        }
      >
        {state.status === 'confirm' && (
          <>
            <p>
              Test se stejným ID ({state.pkg.test.id}) už v prohlížeči je. Nahradí ho „
              {state.pkg.test.title}“. Pokusy a výsledky zůstanou.
            </p>
            {state.running && (
              <p className="mt-2 font-semibold text-fg">
                Test má rozpracovaný pokus. Pokud se otázky nebo obrázky liší, nepůjde v něm
                pokračovat.
              </p>
            )}
          </>
        )}
      </Dialog>
    </>
  );
}
