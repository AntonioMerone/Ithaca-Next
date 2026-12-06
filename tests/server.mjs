import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const defaultMount = '/ithaca-next/';
const visible = /^(?:index\.html|manifest\.webmanifest|sw\.js|sw-assets\.js|(?:src|vendor|assets)\/[a-zA-Z0-9_./-]+)$/;
const mime = {
  '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.mjs': 'text/javascript;charset=utf-8',
  '.css': 'text/css;charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.woff2': 'font/woff2'
};

export async function serve({ port = 0, mount = defaultMount, build = () => '', directory = root, tls, readAsset = path => readFile(resolve(directory, path)) } = {}) {
  const handler = async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/' || pathname === mount.slice(0, -1)) { res.writeHead(302, { Location: mount }).end(); return; }
      const path = decodeURIComponent(pathname.slice(mount.length)) || 'index.html';
      if (!pathname.startsWith(mount) || !visible.test(path) || path.split('/').includes('..') || !['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(404).end('Pagina non trovata'); return;
      }
      let data = await readAsset(path);
      if (path === 'sw-assets.js' && build()) data = Buffer.concat([data, Buffer.from('\nself.ITHACA_BUILD += ' + JSON.stringify(build()) + ';\n')]);
      res.writeHead(200, {
        'Content-Type': mime[extname(path)] ?? 'application/octet-stream',
        'Content-Length': data.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff'
      }).end(req.method === 'HEAD' ? undefined : data);
    } catch { res.writeHead(404).end('Pagina non trovata'); }
  };
  const server = tls ? createTlsServer(tls, handler) : createServer(handler);
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolveListen);
  });
  return { url: (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port + mount,
    close: () => new Promise(resolveClose => server.close(resolveClose)) };
}

if (process.argv[1] && basename(process.argv[1]) === 'server.mjs') {
  const port = Number(process.argv[2] ?? process.env.ITHACA_PORT ?? 4173);
  const { url } = await serve({ port });
  console.log('Ithaca Next → ' + url);
}
