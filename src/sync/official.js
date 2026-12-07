import { requireValue } from '../model.js';
import { config } from './config.js';
import { createDriveClient, DriveError, validDriveId } from './drive-client.js';

export const officialConfigured = Boolean(config.officialEndpoint);
const tokenPattern = /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/;

function officialOrigin() {
  requireValue(officialConfigured, 'L’archivio ufficiale attende la configurazione dell’amministratore.');
  const url = new URL(config.officialEndpoint);
  requireValue(url.protocol === 'https:' && url.origin === config.officialEndpoint && url.hostname.endsWith('.workers.dev'),
    'L’indirizzo del servizio Ithaca non è valido.');
  return url.origin;
}

export async function pairDevice(code) {
  const origin = officialOrigin();
  requireValue(/^[A-Za-z0-9_-]{43}$/.test(code), 'Inserisci il codice Ithaca fornito dall’amministratore.');
  let response;
  try {
    response = await fetch(origin + '/v1/pair', { method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(25_000) });
  } catch { throw new Error('Il servizio Ithaca non è raggiungibile. Riprova quando torna la connessione.'); }
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('Codice Ithaca non valido.');
  if (!response.ok) throw new DriveError(response.status, data?.error?.errors?.[0]?.reason, 0, 'POST /v1/pair');
  requireValue(validDriveId(data?.root) && validDriveId(data?.account?.id) && typeof data.account.email === 'string' &&
    typeof data.token === 'string' && tokenPattern.test(data.token), 'Il servizio Ithaca ha restituito una sessione non valida.');
  return { origin, token: data.token, root: data.root, account: data.account, storageQuota: data.storageQuota };
}

export function usableDevice(device) {
  return officialConfigured && device?.origin === config.officialEndpoint && tokenPattern.test(device?.token) &&
    validDriveId(device.root) && validDriveId(device.account?.id);
}

export function officialDriveClient(device, options = {}) {
  const origin = officialOrigin();
  requireValue(usableDevice(device), 'Autorizza il dispositivo per usare l’archivio ufficiale.');
  return createDriveClient(device.token, { ...options, transport(url, args) {
    // The Drive client uses a virtual Google address for both API paths and upload tickets.
    requireValue(url.origin === 'https://www.googleapis.com', 'Indirizzo Drive non valido.');
    const target = new URL('/v1' + url.pathname + url.search, origin);
    return fetch(target, args);
  } });
}
