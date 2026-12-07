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

function gatewayTransport(origin) {
  return async (url, args) => {
    // The Drive client uses a virtual Google address for both API paths and upload tickets.
    requireValue(url.origin === 'https://www.googleapis.com', 'Indirizzo Drive non valido.');
    const target = new URL('/v1' + url.pathname + url.search, origin);
    if (args.method !== 'PUT') return fetch(target, args);
    const response = await fetch(target, { ...args, headers: { ...args.headers, 'X-Ithaca-Upload-Status': '202' } });
    // Keep Google Drive's resume status inside the client, outside browser redirect handling.
    return response.status === 202 ? new Response(null, { status: 308, headers: response.headers }) : response;
  };
}

export function officialDriveClient(device, options = {}) {
  const origin = officialOrigin();
  requireValue(usableDevice(device), 'Autorizza il dispositivo per usare l’archivio ufficiale.');
  return createDriveClient(device.token, { ...options, transport: gatewayTransport(origin) });
}

const invitePattern = /^[A-Za-z0-9_-]{43}$/;
export const invitationCredential = token => 'IthacaInvite.' + token;

async function workerRequest(token, path, { method = 'GET', body, signal } = {}) {
  const timeout = AbortSignal.timeout(45_000);
  const requestSignal = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal ?? timeout;
  let response;
  try {
    response = await fetch(officialOrigin() + '/v1' + path, { method, credentials: 'omit', cache: 'no-store', redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body), signal: requestSignal });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw new DriveError(0);
  }
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new DriveError(response.status, value?.error?.errors?.[0]?.reason, 0, method + ' invito Ithaca');
  return value;
}

export async function acceptInvitation(token) {
  requireValue(invitePattern.test(token ?? ''), 'Il link di invito non è valido.');
  const value = await workerRequest(invitationCredential(token), '/invite/accept', { method: 'POST' });
  requireValue(validDriveId(value?.root) && validDriveId(value?.trip), 'L’invito non identifica un viaggio valido.');
  return { ...value, token, origin: officialOrigin() };
}

export const manageInvitation = (device, trip, method = 'GET', folder) =>
  workerRequest(device.token, '/invite/' + encodeURIComponent(trip), { method, body: folder && { folder } });
export const ownerInvitations = (device, signal) => workerRequest(device.token, '/invites', { signal });

export function guestDriveClient(guest, options = {}) {
  requireValue(guest.origin === officialOrigin(), 'Il servizio dell’invito non è disponibile.');
  const token = invitationCredential(guest.token);
  const drive = createDriveClient(token, { ...options, transport: gatewayTransport(guest.origin) });
  return { ...drive, async upload(metadata, blob, progress) {
    if (metadata.appProperties.kind !== 'operation') return drive.upload(metadata, blob, progress);
    return workerRequest(token, '/guest-operation', { method: 'POST', signal: options.signal,
      body: { metadata, operation: JSON.parse(await blob.text()) } });
  } };
}
