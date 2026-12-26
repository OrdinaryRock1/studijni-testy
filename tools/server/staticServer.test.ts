// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PortBusyError, serve } from './staticServer';

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'server-test-'));
  await writeFile(join(root, 'index.html'), '<!doctype html>ok');
});
afterAll(() => rm(root, { recursive: true, force: true }));

test('servíruje jen soubory z kořene', async () => {
  const port = await freePort();
  const server = await serve(port, { root });
  const base = `http://localhost:${port}`;
  expect(await (await fetch(`${base}/`)).text()).toContain('ok');
  expect((await fetch(`${base}/..%2f..%2fpackage.json`)).status).toBe(404);
  expect((await fetch(`${base}/neni`)).status).toBe(404);
  await server.close();
});

test('připojená složka servíruje i svůj index.html', async () => {
  const port = await freePort();
  const server = await serve(port, { root: join(root, 'nic'), mounts: { '/pod/': root } });
  expect(await (await fetch(`http://localhost:${port}/pod/`)).text()).toContain('ok');
  expect((await fetch(`http://localhost:${port}/`)).status).toBe(404);
  await server.close();
});

test.each(['127.0.0.1', '::1'])('obsazený port na %s se odmítne', async (host) => {
  const port = await freePort();
  const other = createServer();
  await new Promise<void>((done) => other.listen(port, host, () => done()));
  await expect(serve(port, { root })).rejects.toBeInstanceOf(PortBusyError);
  await new Promise((done) => other.close(done));
});
