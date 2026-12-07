import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { parseEnv } from 'node:util';
import { config } from '../src/sync/config.js';

const redirect = 'http://127.0.0.1:53682/oauth/callback';
const marker = 'ithaca-next-1';
const folderMime = 'application/vnd.google-apps.folder';
const properties = { ithaca: marker, kind: 'archive' };
const secretFile = new URL('./.dev.vars', import.meta.url);
const id = value => /^[A-Za-z0-9_-]{1,160}$/.test(value ?? '');
const verify = (condition, message) => { if (!condition) throw new Error(message); };

async function optionalEnv(file) {
  try { return parseEnv(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

function authorize(clientId, challenge) {
  const state = randomBytes(32).toString('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: config.scope,
    access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'false', state,
    code_challenge_method: 'S256', code_challenge: challenge });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { server.close(); reject(new Error('Autorizzazione non ricevuta entro dieci minuti.')); }, 600_000);
    const server = createServer((request, response) => {
      const callback = new URL(request.url, redirect);
      if (request.method !== 'GET' || callback.pathname !== '/oauth/callback' || callback.searchParams.get('state') !== state) {
        response.writeHead(400).end('Richiesta non valida.');
        return;
      }
      const code = callback.searchParams.get('code');
      response.writeHead(code ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(code ? 'Risposta ricevuta. Torna al terminale per il risultato.' : 'Autorizzazione Google non concessa.');
      clearTimeout(timer);
      server.close();
      if (code) resolve(code);
      else reject(new Error('Autorizzazione Google non concessa.'));
    });
    server.once('error', () => { clearTimeout(timer); reject(new Error('La porta di autorizzazione locale 53682 non è disponibile.')); });
    server.listen(53682, '127.0.0.1', () => process.stdout.write('Apri questo indirizzo e autorizza l’account ufficiale:\n' + url.href + '\n'));
  });
}

async function main() {
  const local = { ...await optionalEnv(new URL('../.env', import.meta.url)), ...process.env };
  const old = await optionalEnv(secretFile);
  const clientId = local.GOOGLE_CLIENT_ID || config.clientId;
  const clientSecret = local.GOOGLE_CLIENT_SECRET;
  const args = process.argv.slice(2);
  const explicitRoot = args[0] === '--archive' && args.length === 2 ? args[1] : undefined;
  const create = args[0] === '--create-root' && args.length === 1;
  verify(args.length === 0 || explicitRoot && id(explicitRoot) || create, 'Uso: node worker/authorize.mjs [--archive ID | --create-root]');
  verify(clientSecret, 'Imposta GOOGLE_CLIENT_SECRET nel file locale .env prima dell’autorizzazione.');
  const verifier = randomBytes(32).toString('base64url');
  const code = await authorize(clientId, createHash('sha256').update(verifier).digest('base64url'));
  const grant = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'error', body: new URLSearchParams({
    code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier
  }) });
  const tokens = await grant.json();
  verify(grant.ok && tokens.access_token && tokens.refresh_token, 'Google non ha concesso accesso offline. Verifica credenziali, callback e consenso.');
  verify(!tokens.scope || tokens.scope.trim() === config.scope, 'Google ha restituito un ambito OAuth diverso da drive.file.');
  verify(!tokens.refresh_token_expires_in, 'Google ha concesso un refresh token a durata limitata. Verifica lo stato di pubblicazione prima di riprovare.');
  const api = async (path, query = {}, method = 'GET', value) => {
    const url = new URL('https://www.googleapis.com/drive/v3/' + path);
    url.search = new URLSearchParams(query);
    const response = await fetch(url, { method, redirect: 'error', headers: { Authorization: 'Bearer ' + tokens.access_token,
      ...(value ? { 'Content-Type': 'application/json' } : {}) }, body: value ? JSON.stringify(value) : undefined });
    verify(response.ok, 'Verifica Drive non riuscita (HTTP ' + response.status + '). Controlla account, API e accesso alla cartella.');
    return response.json();
  };
  const { user } = await api('about', { fields: 'user(permissionId,emailAddress)' });
  verify(id(user?.permissionId) && user?.emailAddress, 'Impossibile identificare l’account Google autorizzato.');
  const expectedAccount = local.GOOGLE_ACCOUNT_ID || old.GOOGLE_ACCOUNT_ID;
  verify(!expectedAccount || user.permissionId === expectedAccount, 'L’account autorizzato è diverso dall’account ufficiale configurato.');
  let root = explicitRoot || old.GOOGLE_ARCHIVE_ID || local.GOOGLE_ARCHIVE_ID;
  if (root) {
    verify(id(root), 'Identificativo cartella ITHACA non valido.');
    const current = await api('files/' + root, { fields: 'id,name,mimeType,appProperties,trashed' });
    verify(!current.trashed && current.mimeType === folderMime && (current.appProperties?.ithaca === marker && current.appProperties?.kind === 'archive' ||
      !current.appProperties?.ithaca && current.name === config.rootName && explicitRoot), 'La cartella scelta non è compatibile con l’archivio ITHACA.');
    if (!current.appProperties?.ithaca) await api('files/' + root, { fields: 'id' }, 'PATCH', { appProperties: properties });
  } else {
    const matches = await api('files', { q: "trashed=false and mimeType='" + folderMime + "' and appProperties has { key='ithaca' and value='" +
      marker + "' } and appProperties has { key='kind' and value='archive' }", pageSize: 2, fields: 'nextPageToken,files(id)' });
    verify(!matches.nextPageToken && matches.files?.length <= 1, 'Sono presenti più archivi. Indica quello corretto con --archive ID.');
    root = matches.files[0]?.id;
    if (!root) {
      verify(create, 'Nessun archivio Ithaca visibile. Usa --archive ID oppure --create-root solo per creare un archivio nuovo.');
      root = (await api('files', { fields: 'id' }, 'POST', { name: config.rootName, mimeType: folderMime, appProperties: properties })).id;
    }
  }
  verify(id(root), 'L’ID dell’archivio non è valido.');
  const pairingCode = old.ITHACA_PAIRING_HASH ? null : randomBytes(32).toString('base64url');
  const values = { APP_ORIGIN: local.APP_ORIGIN || old.APP_ORIGIN || config.origin, GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret,
    GOOGLE_REFRESH_TOKEN: tokens.refresh_token, GOOGLE_ACCOUNT_ID: user.permissionId, GOOGLE_ARCHIVE_ID: root,
    ITHACA_PAIRING_HASH: old.ITHACA_PAIRING_HASH || createHash('sha256').update(pairingCode).digest('hex'),
    ITHACA_DEVICE_KEY: old.ITHACA_DEVICE_KEY || randomBytes(32).toString('hex') };
  await writeFile(secretFile, Object.entries(values).map(([name, value]) => name + '=' + JSON.stringify(value)).join('\n') + '\n', { mode: 0o600 });
  process.stdout.write('Configurazione salvata in worker/.dev.vars. Archivio Drive ' + root + '.\n' +
    (pairingCode ? 'Codice da conservare per autorizzare i dispositivi: ' + pairingCode + '\n' : 'Codice e sessioni dei dispositivi mantenuti.\n'));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
