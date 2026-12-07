import { config } from './config.js';

const api = 'https://www.googleapis.com/drive/v3/';
const uploads = 'https://www.googleapis.com/upload/drive/v3/files';
const fileFields = 'id,name,mimeType,parents,appProperties,size,trashed,sha256Checksum,resourceKey,ownedByMe,capabilities(canEdit,canShare,canAddChildren)';
export const folderMime = 'application/vnd.google-apps.folder';
export const quote = value => "'" + String(value).replace(/[\\']/g, '\\$&') + "'";
export const property = (key, value) => 'appProperties has { key=' + quote(key) + ' and value=' + quote(value) + ' }';
export const validDriveId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);

export class DriveError extends Error {
  constructor(status, reason = '', retryAfter = 0, request = '') {
    super(status === 401 ? 'L’autorizzazione Google è scaduta o è stata revocata. Ricollega Google Drive.'
      : reason === 'storageQuotaExceeded' ? 'Lo spazio disponibile su Google Drive è esaurito.'
      : reason === 'appNotAuthorizedToFile' ? 'Autorizza questa risorsa con Google Picker oppure aprila con Ithaca da Google Drive.'
      : status === 403 ? 'Google Drive non consente l’accesso alla risorsa o ha limitato le richieste.'
      : status === 404 ? 'La risorsa Drive è assente o non accessibile con questa autorizzazione.'
      : status === 429 || status >= 500 ? 'Google Drive è temporaneamente indisponibile o ha limitato le richieste.'
      : status === 0 ? 'Connessione a Google Drive interrotta.' : 'Google Drive ha rifiutato l’operazione (' + status + ').');
    this.status = status;
    this.reason = /^[A-Za-z0-9_]+$/.test(reason) ? reason : '';
    this.retryAfter = retryAfter;
    this.request = request;
  }
}

export const isRetryableDriveError = err => [0, 408, 429].includes(err.status) || err.status >= 500 || ['rateLimitExceeded', 'userRateLimitExceeded'].includes(err.reason);
const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(signal.reason); return; }
  const cancel = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', cancel); resolve(); }, ms);
  signal?.addEventListener('abort', cancel, { once: true });
});

export function createDriveClient(token, { signal, transport = fetch, sleep = wait, options = config, resource } = {}) {
  const keys = new Map();
  function remember(file) {
    if (validDriveId(file?.id) && validDriveId(file.resourceKey)) keys.set(file.id, file.resourceKey);
    return file;
  }
  remember(resource);
  function url(path, query = {}) {
    const result = new URL(path, api);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) result.searchParams.set(k, String(v));
    if (result.origin !== 'https://www.googleapis.com') throw new Error('Endpoint Drive non autorizzato.');
    return result;
  }
  async function send(path, { query, method = 'GET', body, json, headers = {}, allow = [], resume = false } = {}) {
    const target = url(path, query);
    const request = method + ' ' + target.pathname.replace(/(\/drive\/v3\/files\/)[A-Za-z0-9_-]+$/, '$1:id');
    const referenced = new Set([resource?.id, target.pathname.split('/')[4], ...(json?.parents ?? []), query?.addParents, query?.removeParents]);
    for (const match of (query?.q ?? '').matchAll(/'([A-Za-z0-9_-]+)' in parents/g)) referenced.add(match[1]);
    const resourceKeys = [...referenced].filter(id => keys.has(id)).map(id => id + '/' + keys.get(id)).join(',');
    signal?.throwIfAborted();
    const timeout = resume || target.pathname === new URL(uploads).pathname ? 60_000 : 25_000;
    const canCombine = typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function';
    const fallback = canCombine && query?.alt !== 'media' ? null : new AbortController();
    const deadline = fallback ? setTimeout(() => fallback.abort(), timeout) : null;
    const cancel = () => fallback.abort(signal.reason);
    if (fallback) signal?.addEventListener('abort', cancel, { once: true });
    const timed = fallback?.signal ?? AbortSignal.timeout(timeout);
    const requestSignal = signal && !fallback ? AbortSignal.any([signal, timed]) : timed;
    let response;
    try {
      response = await transport(target, { method, signal: requestSignal, cache: 'no-store', credentials: 'omit',
        referrerPolicy: 'no-referrer', redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(resourceKeys ? { 'X-Goog-Drive-Resource-Keys': resourceKeys } : {}),
          ...(resume ? { 'X-GUploader-No-308': 'yes' } : {}), ...headers },
        body: json === undefined ? body : JSON.stringify(json)
      });
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw new DriveError(0, '', 0, request);
    } finally {
      if (fallback) {
        clearTimeout(deadline);
        signal?.removeEventListener('abort', cancel);
      }
    }
    if (resume && response.ok && response.headers.get('X-HTTP-Status-Code-Override') === '308') {
      return new Response(null, { status: 308, headers: response.headers });
    }
    if (response.ok || allow.includes(response.status)) return response;
    const parsed = await response.json().catch(() => null);
    const delay = response.headers.get('Retry-After');
    const retryAfter = delay ? (/^\d+$/.test(delay) ? Number(delay) * 1000 : Math.max(0, Date.parse(delay) - Date.now())) : 0;
    throw new DriveError(response.status, parsed?.error?.errors?.[0]?.reason, retryAfter || 0, request);
  }
  async function retry(work) {
    for (let attempt = 0; ; attempt++) {
      try { return await work(); }
      catch (error) {
        if (!isRetryableDriveError(error) || attempt + 1 >= options.attempts) throw error;
        await sleep(Math.min(60_000, Math.max(error.retryAfter, options.retryBase * 2 ** attempt * (.6 + Math.random() * .8))), signal);
      }
    }
  }
  const read = (path, query) => retry(async () => (await send(path, { query })).json());
  const idPath = id => {
    if (!validDriveId(id)) throw new Error('Identificativo Drive non valido.');
    return 'files/' + id;
  };
  const get = async id => remember(await read(idPath(id), { fields: fileFields }));
  const permissionPath = id => idPath(id) + '/permissions';
  function singlePermission(id, permissionId) {
    if (!validDriveId(permissionId)) throw new Error('Autorizzazione Drive non valida.');
    return permissionPath(id) + '/' + permissionId;
  }
  async function confirmed(id) {
    try { return await get(id); }
    catch (error) { if (error.status !== 404) throw error; return null; }
  }
  function verify(actual, expected) {
    if (!actual || actual.id !== expected.id || actual.trashed || actual.mimeType !== expected.mimeType ||
      expected.parents?.some(parent => !actual.parents?.includes(parent)) ||
      Object.entries(expected.appProperties || {}).some(([key, value]) => actual.appProperties?.[key] !== value)) {
      throw new Error('Risorsa Drive incompatibile con l’operazione in attesa.');
    }
    return actual;
  }
  async function existingOrCreate(metadata) {
    return retry(async () => {
      try {
        return verify(await (await send('files', { method: 'POST', query: { fields: fileFields }, json: metadata })).json(), metadata);
      } catch (error) {
        if (error.status !== 409 && !isRetryableDriveError(error)) throw error;
        const existing = await confirmed(metadata.id);
        if (existing) return verify(existing, metadata);
        throw error;
      }
    });
  }
  function nextByte(response, length) {
    const range = response.headers.get('Range');
    const end = range && /^bytes=0-(\d+)$/.exec(range);
    const byte = end ? Number(end[1]) + 1 : 0;
    if (range && !end || !Number.isSafeInteger(byte) || byte < 0 || byte > length) throw new Error('Intervallo di upload Drive non valido.');
    return byte;
  }
  async function upload(metadata, blob, progress = () => {}, checkpoint) {
    const old = checkpoint?.fresh ? null : await confirmed(metadata.id);
    const check = file => {
      const verified = verify(file, metadata);
      if (Number(verified.size) !== blob.size) throw new Error('Dimensione del file Drive non corrispondente.');
      return verified;
    };
    async function finish(file, clearCheckpoint = true) {
      const verified = check(file);
      if (checkpoint && blob.size && clearCheckpoint) await checkpoint.save(null);
      progress(blob.size, blob.size);
      return verified;
    }
    if (old) return finish(old);
    const saved = checkpoint?.fresh ? null : await checkpoint?.load();
    if ((!saved && blob.size <= 256 * 1024) || !blob.size) {
      const boundary = 'ithaca-' + crypto.randomUUID();
      const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata), '\r\n--' + boundary + '\r\nContent-Type: ' + metadata.mimeType + '\r\n\r\n',
        blob, '\r\n--' + boundary + '--\r\n']);
      return retry(async () => {
        try {
          return await finish(await (await send(uploads, { query: { uploadType: 'multipart', fields: fileFields }, method: 'POST', body,
            headers: { 'Content-Type': 'multipart/related; boundary=' + boundary } })).json(), Boolean(saved));
        } catch (error) {
          if (error.status !== 409 && !isRetryableDriveError(error)) throw error;
          const existing = await confirmed(metadata.id);
          if (existing) return finish(existing, Boolean(saved));
          throw error;
        }
      });
    }
    function validSession(value) {
      try {
        const target = new URL(value);
        return target.origin === 'https://www.googleapis.com' && target.pathname === new URL(uploads).pathname &&
          !target.username && !target.password && !target.hash && target.searchParams.has('upload_id');
      } catch { return false; }
    }
    let session = saved?.size === blob.size && saved.mime === metadata.mimeType && validSession(saved.uri) ? saved.uri : null;
    if (saved && !session) await checkpoint.save(null);
    const probe = () => retry(() => send(session, { method: 'PUT', headers: { 'Content-Range': 'bytes */' + blob.size }, allow: [308], resume: true }));
    for (let sessionAttempt = 0; sessionAttempt < options.attempts; sessionAttempt++) {
      let offset = 0;
      let stalled = 0;
      let stalledSession = false;
      try {
        if (session) {
          const current = await probe();
          if (current.status !== 308) return await finish(await current.json());
          offset = nextByte(current, blob.size);
          progress(offset, blob.size);
        } else {
          const init = await retry(() => send(uploads, { query: { uploadType: 'resumable', fields: fileFields }, method: 'POST', json: metadata,
            headers: { 'X-Upload-Content-Type': metadata.mimeType, 'X-Upload-Content-Length': String(blob.size) } }));
          const location = init.headers.get('Location');
          if (!validSession(location)) throw new Error('Google Drive non ha restituito una sessione di upload valida.');
          session = location;
          if (checkpoint) await checkpoint.save({ uri: session, size: blob.size, mime: metadata.mimeType });
        }
        while (offset < blob.size) {
          signal?.throwIfAborted();
          const end = Math.min(blob.size, offset + options.chunk);
          const bytes = await blob.slice(offset, end).arrayBuffer();
          if (bytes.byteLength !== end - offset) throw new Error('Lettura incompleta del documento da caricare.');
          let response;
          try {
            response = await send(session, { method: 'PUT', body: bytes,
              headers: { 'Content-Type': metadata.mimeType, 'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + blob.size },
              allow: [308], resume: true });
          } catch (error) {
            if (!isRetryableDriveError(error)) throw error;
            response = await probe();
          }
          if (response.status !== 308) return await finish(await response.json());
          const next = nextByte(response, blob.size);
          if (next <= offset && ++stalled >= options.attempts) {
            stalledSession = true;
            throw new DriveError(0, '', 0, 'PUT /upload/drive/v3/files');
          }
          if (next > offset) stalled = 0;
          offset = next;
          progress(offset, blob.size);
        }
        const complete = await confirmed(metadata.id);
        if (complete) return await finish(complete);
        throw new DriveError(0);
      } catch (error) {
        const expired = error.status === 404 || error.status === 410;
        if (error.status !== 409 && !expired && !isRetryableDriveError(error)) throw error;
        if (expired || stalledSession) {
          session = null;
          if (checkpoint) await checkpoint.save(null);
        }
        const complete = await confirmed(metadata.id);
        if (complete) return await finish(complete);
        if (sessionAttempt + 1 === options.attempts) throw error;
        await sleep(Math.min(60_000, Math.max(error.retryAfter || 0, options.retryBase * 2 ** sessionAttempt)), signal);
      }
    }
  }
  return {
    about: () => read('about', { fields: 'user(emailAddress,permissionId),storageQuota(limit,usage)' }),
    remember,
    async list(query, { includePermissions = false } = {}) {
      const files = [];
      let pageToken;
      do {
        const page = await read('files', { q: 'trashed=false and (' + query + ')', spaces: 'drive', pageSize: 100,
          fields: 'nextPageToken,files(' + fileFields + (includePermissions ? ',permissions(id,type,role,allowFileDiscovery,permissionDetails(inherited))' : '') + ')', pageToken });
        files.push(...(page.files || []).map(remember));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return files;
    },
    get,
    async permissions(id) {
      const permissions = [];
      let pageToken;
      do {
        const page = await read(permissionPath(id), { pageToken, fields: 'nextPageToken,permissions(id,type,role,allowFileDiscovery,permissionDetails)' });
        permissions.push(...page.permissions ?? []);
        pageToken = page.nextPageToken;
      } while (pageToken);
      return permissions;
    },
    enableLink: (id, current) => retry(async () => (await send(current ? singlePermission(id, current.id) : permissionPath(id), {
      method: current ? 'PATCH' : 'POST', query: { fields: 'id,type,role,allowFileDiscovery' },
      json: { ...(!current && { type: 'anyone' }), role: 'writer', allowFileDiscovery: false }
    })).json()),
    revokeLink: async (id, permissionId) => {
      try { await retry(() => send(singlePermission(id, permissionId), { method: 'DELETE' })); }
      catch (error) { if (error.status !== 404) throw error; }
    },
    async generateId() {
      const { ids } = await read('files/generateIds', { count: 1, space: 'drive' });
      if (!validDriveId(ids?.[0])) throw new Error('Google Drive non ha assegnato un identificativo valido.');
      return ids[0];
    },
    createFolder: metadata => existingOrCreate({ ...metadata, mimeType: folderMime }),
    tag: (id, appProperties) => retry(async () => (await send(idPath(id), { method: 'PATCH', json: { appProperties }, query: { fields: fileFields } })).json()),
    rename: (id, name) => retry(async () => (await send(idPath(id), { method: 'PATCH', json: { name }, query: { fields: fileFields } })).json()),
    move: (id, from, to) => retry(async () => {
      const query = { addParents: to, removeParents: from, fields: fileFields };
      try { return await (await send(idPath(id), { method: 'PATCH', json: {}, query })).json(); }
      catch (error) {
        if (!isRetryableDriveError(error) && error.status !== 400) throw error;
        const current = await get(id);
        if (current.parents?.includes(to) && !current.parents.includes(from)) return current;
        throw error;
      }
    }),
    trash: id => retry(() => send(idPath(id), { method: 'PATCH', json: { trashed: true } })),
    upload,
    download: (id, maxBytes) => retry(async () => {
      const response = await send(idPath(id), { query: { alt: 'media' } });
      const length = response.headers.get('Content-Length');
      if (length && Number(length) > maxBytes) throw new Error('Il file remoto supera la dimensione prevista.');
      if (!response.body) {
        const blob = await response.blob();
        if (blob.size > maxBytes) throw new Error('Dimensione remota non valida.');
        return blob;
      }
      const reader = response.body.getReader();
      const bounded = new Response(new ReadableStream({
        async pull(controller) {
          const idle = setTimeout(() => {
            controller.error(new DriveError(0, '', 0, 'GET /drive/v3/files/:id'));
            reader.cancel().catch(() => {});
          }, 60_000);
          try {
            const { done, value } = await reader.read();
            if (done) { if (controller.desiredSize !== null) controller.close(); return; }
            maxBytes -= value.byteLength;
            if (maxBytes < 0) {
              await reader.cancel();
              throw new Error('Dimensione remota non valida.');
            }
            controller.enqueue(value);
          } finally { clearTimeout(idle); }
        },
        cancel(reason) { return reader.cancel(reason); }
      }));
      return bounded.blob().catch(error => {
        if (signal?.aborted || maxBytes < 0) throw error;
        throw new DriveError(0);
      });
    }),
    async startToken() { return (await read('changes/startPageToken')).startPageToken; },
    changes: pageToken => read('changes', { pageToken, pageSize: 100, spaces: 'drive', includeRemoved: true,
      fields: 'nextPageToken,newStartPageToken,changes(removed,fileId,file(' + fileFields + '))' })
  };
}
