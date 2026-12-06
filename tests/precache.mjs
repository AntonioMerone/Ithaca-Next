import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const paths = ['index.html', 'manifest.webmanifest'];
for (const directory of ['assets', 'src', 'vendor']) {
  const entries = await readdir(new URL(directory + '/', root), { recursive: true, withFileTypes: true });
  const base = new URL(directory + '/', root);
  for (const entry of entries) {
    if (!entry.isFile() || !/\.(?:js|mjs|css|svg|png|woff2|ttf|pfb|wasm|bcmap|icc|bin|webmanifest)$/.test(entry.name)) continue;
    const relative = entry.parentPath.replaceAll('\\', '/').split('/' + directory).at(-1).replace(/^\//, '');
    paths.push([directory, relative, entry.name].filter(Boolean).join('/'));
  }
}
paths.sort();
const hash = createHash('sha256');
for (const name of ['sw.js', ...paths]) hash.update(name).update(await readFile(new URL(name, root)));
const code = '// Generato da npm run precache.\nself.ITHACA_BUILD = ' + JSON.stringify(hash.digest('hex').slice(0, 20)) +
  ';\nself.ITHACA_FILES = ' + JSON.stringify(paths.map(path => './' + path), null, 2) + ';\n';
await writeFile(new URL('sw-assets.js', root), code);
console.log(paths.length + ' risorse offline.');
