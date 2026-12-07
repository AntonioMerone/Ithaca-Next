import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export function simulatedDrive({ scoped = false, overrideResume = false } = {}) {
  const files = new Map();
  const sessions = new Map();
  const changes = [];
  const permissions = new Map();
  const uploadFaults = new Map();
  const chunks = [];
  let serial = 0;
  let losePath;
  let failDownload;
  let corruptDownload;
  let quota;
  let revoke;
  let rejectChanges;
  const origin = 'https://www.googleapis.com';
  const nextId = () => 'synthetic-' + ++serial;
  const meta = file => file?.metadata;
  const save = (metadata, content, owner = 'viaggi') => {
    const file = { metadata: { ...metadata, ...(content ? { size: String(content.length),
      sha256Checksum: createHash('sha256').update(content).digest('hex') } : {}) }, content, owner };
    files.set(metadata.id, file);
    changes.push({ file: file.metadata, fileId: metadata.id });
    return file.metadata;
  };
  function canAccess(id, actor, depth = 0) {
    const file = files.get(id);
    return file && !file.metadata.trashed && (!scoped || file.owner === actor || permissions.get(id)?.some(entry => entry.type === 'anyone') ||
      depth < 8 && file.metadata.parents?.some(parent => canAccess(parent, actor, depth + 1)));
  }
  const projected = (id, actor) => ({ ...files.get(id).metadata, ownedByMe: files.get(id).owner === actor,
    ...(files.get(id).owner === actor && { permissions: permissions.get(id) ?? [] }),
    capabilities: { canEdit: canAccess(id, actor), canAddChildren: canAccess(id, actor), canShare: files.get(id).owner === actor } });
  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const auth = request.headers().authorization;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'access-control-allow-headers': '*', 'access-control-expose-headers': 'Location, Range, Content-Length, X-HTTP-Status-Code-Override' };
    const send = (json, status = 200) => route.fulfill({ json, status, headers });
    const error = (status, reason) => send({ error: { errors: [{ reason }] } }, status);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (revoke || auth === 'Bearer synthetic-revoked') return error(401, 'authError');
    assert.match(auth, /^Bearer synthetic-(primary|other)$/);
    const actor = auth.endsWith('other') ? 'altro' : 'viaggi';
    const path = url.pathname;
    if (path === '/drive/v3/about') {
      const emailAddress = actor + '@example.invalid';
      return send({ user: { emailAddress, permissionId: emailAddress.split('@')[0] }, storageQuota: { limit: '1000000000', usage: '1000000' } });
    }
    if (path.endsWith('/generateIds')) return send({ ids: [nextId()] });
    if (path.endsWith('/startPageToken')) return send({ startPageToken: String(changes.length) });
    if (path === '/drive/v3/changes') {
      if (rejectChanges) return error(403, 'insufficientPermissions');
      const start = Number(url.searchParams.get('pageToken'));
      const next = Math.min(changes.length, start + 2);
      return send({ changes: changes.slice(start, next).filter(change => canAccess(change.fileId, actor)),
        ...(next < changes.length ? { nextPageToken: String(next) } : { newStartPageToken: String(next) }) });
    }
    const acl = /^\/drive\/v3\/files\/([^/]+)\/permissions(?:\/([^/]+))?$/.exec(path);
    if (acl) {
      const [, id, permissionId] = acl;
      if (!canAccess(id, actor)) return error(404, 'notFound');
      if (files.get(id).owner !== actor) return error(403, 'insufficientPermissions');
      const existing = permissions.get(id) ?? [];
      if (method === 'GET') return send({ permissions: existing });
      if (method === 'DELETE') {
        permissions.set(id, existing.filter(entry => entry.id !== permissionId));
        return route.fulfill({ status: 204, headers });
      }
      const permission = { type: 'anyone', ...request.postDataJSON(), id: permissionId ?? 'native-link' };
      permissions.set(id, [...existing.filter(entry => entry.id !== permission.id), permission]);
      const folder = files.get(id);
      folder.metadata.resourceKey ??= 'key-' + id;
      return send(permission);
    }
    if (path === '/drive/v3/files' && method === 'POST') {
      const info = request.postDataJSON();
      if (files.has(info.id)) return error(409, 'alreadyExists');
      if (scoped && info.parents?.some(id => !canAccess(id, actor))) return error(404, 'notFound');
      return send(save(info, undefined, actor));
    }
    if (path === '/drive/v3/files') {
      const q = url.searchParams.get('q');
      const marks = [...q.matchAll(/key='([^']+)' and value='([^']+)'/g)];
      const parent = /'([^']+)' in parents/.exec(q)?.[1];
      const mime = /mimeType='([^']+)'/.exec(q)?.[1];
      const name = /name='([^']+)'/.exec(q)?.[1];
      const all = [...files.keys()].filter(id => canAccess(id, actor)).map(id => projected(id, actor))
        .filter(row => (!parent || row.parents?.includes(parent)) && (!name || name === row.name) &&
          (!mime || mime === row.mimeType) && marks.every(([, key, value]) => row.appProperties?.[key] === value));
      const start = Number(url.searchParams.get('pageToken') ?? 0);
      const page = all.slice(start, start + 2);
      return send({ files: page, ...(start + page.length < all.length ? { nextPageToken: String(start + page.length) } : {}) });
    }
    if (path.startsWith('/upload/') && method === 'POST') {
      if (quota) return error(403, 'storageQuotaExceeded');
      if (url.searchParams.get('uploadType') === 'multipart') {
        const boundary = request.headers()['content-type'].split('boundary=')[1];
        const body = request.postDataBuffer();
        const metadataStart = body.indexOf('\r\n\r\n') + 4;
        const mediaStart = body.indexOf('\r\n--' + boundary, metadataStart);
        const dataStart = body.indexOf('\r\n\r\n', mediaStart) + 4;
        const dataEnd = body.lastIndexOf('\r\n--' + boundary);
        const info = JSON.parse(body.subarray(metadataStart, mediaStart));
        const fault = uploadFaults.get(info.name);
        if (fault && !fault.offset) return error(fault.status, fault.reason);
        if (files.has(info.id)) return error(409, 'alreadyExists');
        if (scoped && info.parents?.some(id => !canAccess(id, actor))) return error(404, 'notFound');
        const result = save(info, body.subarray(dataStart, dataEnd), actor);
        if (losePath === info.appProperties.kind) { losePath = undefined; return route.abort('failed'); }
        return send(result);
      }
      const info = request.postDataJSON();
      const fault = uploadFaults.get(info.name);
      if (fault && !fault.offset) return error(fault.status, fault.reason);
      if (files.has(info.id)) return error(409, 'alreadyExists');
      if (scoped && info.parents?.some(id => !canAccess(id, actor))) return error(404, 'notFound');
      const id = nextId();
      sessions.set(id, { info, parts: [], size: 0, actor });
      return route.fulfill({ status: 200, headers: { ...headers, location: origin + '/upload/drive/v3/files?upload_id=' + id } });
    }
    if (path.startsWith('/upload/') && method === 'PUT') {
      const session = sessions.get(url.searchParams.get('upload_id'));
      if (!session || session.actor !== actor || scoped && session.info.parents?.some(id => !canAccess(id, actor))) return error(404, 'notFound');
      const range = request.headers()['content-range'];
      const total = Number(range.split('/')[1]);
      if (overrideResume) assert.equal(request.headers()['x-guploader-no-308'], 'yes');
      const ready = () => route.fulfill({ status: overrideResume ? 200 : 308, headers: { ...headers,
        ...(overrideResume && { 'X-HTTP-Status-Code-Override': '308' }), ...(session.size ? { range: 'bytes=0-' + (session.size - 1) } : {}) } });
      if (range.includes('*')) return files.has(session.info.id) ? send(meta(files.get(session.info.id))) : ready();
      const fault = uploadFaults.get(session.info.name);
      if (fault && session.size >= fault.offset) {
        if (fault.delay) await new Promise(resolve => setTimeout(resolve, fault.delay));
        if (fault.status) return error(fault.status, fault.reason);
      }
      chunks.push({ name: session.info.name, offset: session.size });
      assert.equal(Number(/bytes (\d+)/.exec(range)[1]), session.size);
      const bytes = request.postDataBuffer();
      session.size += bytes.length;
      session.parts.push(bytes);
      const result = session.size === total ? save(session.info, Buffer.concat(session.parts), actor) : null;
      if (losePath === session.info.appProperties.kind) { losePath = undefined; return route.abort('failed'); }
      return result ? send(result) : ready();
    }
    const id = path.split('/').at(-1);
    const file = files.get(id);
    if (!canAccess(id, actor)) return error(404, 'notFound');
    if (scoped && actor !== file.owner && file.metadata.resourceKey && !(request.headers()['x-goog-drive-resource-keys'] ?? '').includes(id + '/' + file.metadata.resourceKey)) {
      return error(404, 'notFound');
    }
    if (method === 'PATCH') {
      const metadata = { ...file.metadata, ...request.postDataJSON() };
      if (url.searchParams.has('addParents')) metadata.parents = [url.searchParams.get('addParents')];
      return send(save(metadata, file.content, file.owner));
    }
    if (url.searchParams.get('alt') === 'media') {
      if (failDownload === file.metadata.appProperties.kind) { failDownload = undefined; return route.abort('failed'); }
      if (corruptDownload === file.metadata.appProperties.kind) {
        corruptDownload = undefined;
        const bytes = Buffer.from(file.content);
        bytes[0] ^= 1;
        return route.fulfill({ body: bytes, headers, contentType: file.metadata.mimeType });
      }
      return route.fulfill({ body: file.content, headers, contentType: file.metadata.mimeType });
    }
    return send(projected(id, actor));
  }
  return {
    async fetch(input, init) {
      const request = new Request(input, init);
      const bytes = Buffer.from(await request.arrayBuffer());
      return handle({ request: () => ({ url: () => request.url, method: () => request.method,
        headers: () => Object.fromEntries(request.headers), postData: () => bytes.toString(), postDataBuffer: () => bytes,
        postDataJSON: () => JSON.parse(bytes.toString()) }),
      abort() { throw new TypeError('Trasferimento simulato interrotto'); },
      fulfill({ json, status, headers, body, contentType }) {
        if (json !== undefined) return Response.json(json, { status, headers });
        return new Response(body, { status, headers: contentType ? { ...headers, 'Content-Type': contentType } : headers });
      } });
    },
    seed(metadata, bytes, owner) { return save(metadata, bytes, owner); },
    async install(context) {
      await context.route(origin + '/**', handle);
      await context.route('https://accounts.google.com/gsi/client', route => route.fulfill({
        contentType: 'application/javascript', body: `window.google = { accounts: { oauth2: { initTokenClient(options) { return {
          requestAccessToken(override) { const outcome = window.syntheticAuth || 'primary';
            window.syntheticLoginHint = override?.login_hint;
            if (outcome === 'denied') options.callback({ error: 'access_denied' });
            else if (outcome === 'popup') options.error_callback({ type: 'popup_failed_to_open' });
            else options.callback({ access_token: 'synthetic-' + outcome, scope: options.scope, expires_in: 3600 });
          }
        }; } } } };`
      }));
    },
    files: () => [...files.values()].map(meta),
    chunks: () => chunks,
    failUpload(name, fault) { if (fault) uploadFaults.set(name, { offset: 0, ...fault }); else uploadFaults.delete(name); },
    loseResponse(kind) { losePath = kind; },
    interruptDownload(kind) { failDownload = kind; },
    corruptDownload(kind) { corruptDownload = kind; },
    exhaustQuota(value) { quota = value; },
    failChanges(value) { rejectChanges = value; },
    placeInLegacyImages(assetId) {
      const file = files.get(assetId);
      const documents = files.get(file.metadata.parents[0]).metadata;
      const { ithaca, archive, trip } = documents.appProperties;
      const folder = save({ id: nextId(), name: 'Immagini', mimeType: 'application/vnd.google-apps.folder', parents: documents.parents,
        appProperties: { ithaca, archive, trip, kind: 'images' } });
      save({ ...file.metadata, parents: [folder.id] }, file.content);
      return folder.id;
    },
    revoke(value) { revoke = value; }
  };
}
