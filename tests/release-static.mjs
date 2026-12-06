import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { basename, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicRoot = resolve(root, 'dist', 'ithaca-next');
const served = /^(?:index\.html|manifest\.webmanifest|(?:assets|src|vendor)\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:js|mjs|css|svg|png|woff2|ttf|pfb|wasm|bcmap|icc|bin))$/;
const license = /^(?:LICENSE(?:_[A-Z0-9_]+)?|fflate-LICENSE)$/;

async function checkDirectory(directory, allowed) {
  for (const entry of await readdir(directory, { withFileTypes: true, recursive: true })) {
    const name = relative(directory, resolve(entry.parentPath, entry.name)).split(sep).join('/');
    if (!entry.isDirectory() && (!entry.isFile() || !allowed.has(name))) {
      throw new Error('Elemento estraneo nella cartella di distribuzione: ' + name);
    }
  }
}

export async function stageStatic() {
  const content = await readFile(resolve(root, 'sw-assets.js'), 'utf8');
  const match = /self\.ITHACA_FILES = (\[[\s\S]*\]);\s*$/.exec(content);
  if (!match) throw new Error('Elenco precache non valido. Esegui npm run precache.');
  const paths = JSON.parse(match[1]);
  if (!Array.isArray(paths) || !paths.every(path => typeof path === 'string' && path.startsWith('./') && served.test(path.slice(2)))) {
    throw new Error('La precache contiene un percorso estraneo alla distribuzione statica.');
  }
  const allowed = new Set(['.nojekyll', 'sw.js', 'sw-assets.js', ...paths.map(path => path.slice(2))]);
  const vendor = await readdir(resolve(root, 'vendor'), { withFileTypes: true, recursive: true });
  for (const file of vendor) {
    if (file.isFile() && license.test(file.name)) allowed.add(relative(root, resolve(file.parentPath, file.name)).split(sep).join('/'));
  }
  await mkdir(publicRoot, { recursive: true });
  await checkDirectory(publicRoot, allowed);
  for (const name of allowed) {
    const target = resolve(publicRoot, name);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(resolve(root, name), target);
  }
  await checkDirectory(publicRoot, allowed);
  return { directory: publicRoot, count: allowed.size };
}

if (process.argv[1] && basename(process.argv[1]) === 'release-static.mjs') {
  const { directory, count } = await stageStatic();
  console.log(count + ' file per la distribuzione: ' + directory);
}
