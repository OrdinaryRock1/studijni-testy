/**
 * Malý statický server jen pro tento počítač (obě adresy zpětné smyčky). Používají ho E2E testy
 * k ověření webu sestaveného pro podadresář.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const LOOPBACK = ['127.0.0.1', '::1'];

export class PortBusyError extends Error {
  constructor(readonly port: number) {
    super(`Port ${port} je obsazený.`);
    this.name = 'PortBusyError';
  }
}

const listens = (host: string, port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ host, port });
    const finish = (value: boolean) => {
      socket.destroy();
      done(value);
    };
    socket.setTimeout(1000, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });

/** Poslouchá už někdo na `localhost:port`? `localhost` může vést na IPv4 i IPv6. */
export async function isPortBusy(port: number): Promise<boolean> {
  return (await Promise.all(LOOPBACK.map((host) => listens(host, port)))).some(Boolean);
}

export interface StaticOptions {
  root: string;
  /** Předpona URL → adresář, má přednost před `root`. */
  mounts?: Record<string, string>;
  /** Volá se pro každý požadavek (E2E testy). */
  onRequest?: (path: string) => void;
}

async function handle(options: StaticOptions, req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  // Jiná adresa než localhost by v prohlížeči znamenala jinou databázi.
  const host = req.headers.host ?? '';
  if (/^(127\.0\.0\.1|\[::1\]):\d+$/.test(host)) {
    res.writeHead(308, { location: `http://localhost:${host.split(':').at(-1)}${req.url}` }).end();
    return;
  }
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  options.onRequest?.(path);
  const mount = Object.entries(options.mounts ?? {}).find(([prefix]) => path.startsWith(prefix));
  const root = resolve(mount ? mount[1] : options.root);
  const rel = (mount ? path.slice(mount[0].length) : path.slice(1)) || 'index.html';
  const file = resolve(join(root, rel));
  const found = file.startsWith(root + sep) && (await stat(file).catch(() => null))?.isFile();
  if (!found) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Nenalezeno');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
}

/** Spustí server, nebo vyhodí `PortBusyError`. Jiný port nikdy nezkouší. */
export async function serve(port: number, options: StaticOptions) {
  if (await isPortBusy(port)) throw new PortBusyError(port);
  const servers: Server[] = [];
  const close = async () => {
    await Promise.all(
      servers.map(
        (s) =>
          new Promise<void>((done) => {
            s.close(() => done());
            s.closeAllConnections();
          }),
      ),
    );
  };
  for (const host of LOOPBACK) {
    const server = createServer((req, res) => {
      handle(options, req, res).catch(() => res.destroy());
    });
    try {
      await new Promise<void>((done, fail) => {
        server.once('error', fail);
        server.listen({ host, port, exclusive: true }, () => done());
      });
      servers.push(server);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Počítač bez IPv6 adresu ::1 nemá.
      if (host === '::1' && (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT')) continue;
      await close();
      if (code === 'EADDRINUSE' || code === 'EACCES') throw new PortBusyError(port);
      throw error;
    }
  }
  return { close };
}
