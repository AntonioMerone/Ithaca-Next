import { GatewayError, boundedBody, check, parseJson, resourceId, security, sha256 } from './security.js';
import { fields, folderMime, googleClient, googleOrigin, uploadPath } from './google.js';

const marker = 'ithaca-next-1';
const folders = ['trip', 'documents', 'operations', 'images'];
const pageSize = 12;
const chunkSize = 1024 * 1024;
const metadataSize = 65_536;
const operationSize = 16 * 1024 * 1024;
const mime = value => typeof value === 'string' && /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/.test(value);
const filePath = id => '/drive/v3/files/' + id;
const property = (key, value) => "appProperties has { key='" + key + "' and value='" + value + "' }";

function properties(raw, root) {
  if (!raw || typeof raw !== 'object' || raw.ithaca !== marker || raw.archive !== root) return false;
  if (!resourceId(raw.trip) || ![...folders, 'operation', 'asset'].includes(raw.kind)) return false;
  if (folders.includes(raw.kind)) return Object.keys(raw).length === 4;
  if (!resourceId(raw.logical)) return false;
  return raw.kind === 'asset' ? Object.keys(raw).length === 6 && sha256(raw.sha) : Object.keys(raw).length === 5;
}

function archiveQuery(q, root) {
  let rest = /^trashed=false and \(([^\r\n]{1,2048})\)$/.exec(q ?? '')?.[1];
  check(rest);
  const parsed = new Map();
  while (rest) {
    const tag = /^appProperties has \{ key='(ithaca|archive|kind|trip|logical|sha)' and value='([A-Za-z0-9_-]{1,160})' \}/.exec(rest);
    const parent = /^'([A-Za-z0-9_-]{1,160})' in parents/.exec(rest);
    const type = rest.startsWith("mimeType='" + folderMime + "'") ? "mimeType='" + folderMime + "'" : '';
    const expression = tag?.[0] ?? parent?.[0] ?? type;
    check(expression);
    const key = tag?.[1] ?? (parent ? 'parent' : 'mime');
    check(!parsed.has(key));
    parsed.set(key, tag?.[2] ?? parent?.[1] ?? folderMime);
    rest = rest.slice(expression.length);
    if (rest) { check(rest.startsWith(' and ') && rest.length > 5); rest = rest.slice(5); }
  }
  check(parsed.get('archive') === root && parsed.get('ithaca') === marker, 403, 'outsideArchive');
  const filters = [...parsed].map(([key, value]) => key === 'parent' ? "'" + value + "' in parents" :
    key === 'mime' ? "mimeType='" + folderMime + "'" : property(key, value));
  return { q: 'trashed=false and ' + filters.join(' and '), parent: parsed.get('parent') };
}

const pointer = (query, name, required = false) => {
  const value = query.get(name);
  check(value ? value.length <= 2048 && /^[\x21-\x7e]+$/.test(value) : !required);
  return value ?? undefined;
};

const isName = name => typeof name === 'string' && name.trim() && name.length <= 32_000 && !name.includes('\0');
const jsonify = (body, status = 200, headers = {}) => Response.json(body, { status, headers });

function validatedArchive(google, root) {
  const known = new Map();
  function get(id) {
    if (!known.has(id)) known.set(id, google.read(filePath(id), { fields }));
    return known.get(id);
  }
  async function allowed(file) {
    if (!resourceId(file?.id) || file.trashed) return false;
    const tags = file.appProperties;
    if (file.id === root) return file.mimeType === folderMime && tags?.ithaca === marker && tags?.kind === 'archive';
    if (!properties(tags, root) || file.parents?.length !== 1) return false;
    const [parent] = file.parents;
    if (tags.kind === 'trip') return parent === root && file.mimeType === folderMime;
    if (!resourceId(parent) || parent === file.id || parent === root) return false;
    const expected = folders.includes(tags.kind) ? ['trip'] : tags.kind === 'operation' ? ['operations'] : ['documents', 'images'];
    let container;
    try { container = await get(parent); }
    catch (error) { if (error.status === 404) return false; throw error; }
    if (!expected.includes(container.appProperties?.kind) || container.appProperties.trip !== tags.trip) return false;
    return (folders.includes(tags.kind) ? file.mimeType === folderMime : file.mimeType !== folderMime) && await allowed(container);
  }
  async function file(id) {
    const data = await get(id);
    check(data.id === id && await allowed(data), 404, 'outsideArchive');
    return data;
  }
  async function metadata(value, isFolder) {
    check(value && Object.keys(value).length === 5 && resourceId(value.id) && value.id !== root && isName(value.name) &&
      properties(value.appProperties, root) && Array.isArray(value.parents) && value.parents.length === 1 && resourceId(value.parents[0]));
    const tags = value.appProperties;
    const parent = await file(value.parents[0]);
    if (isFolder) {
      check(value.mimeType === folderMime && (tags.kind === 'trip' ? parent.id === root :
        ['documents', 'operations'].includes(tags.kind) && parent.appProperties.kind === 'trip' && parent.appProperties.trip === tags.trip), 403, 'outsideArchive');
    } else {
      check(mime(value.mimeType) && !value.mimeType.startsWith('application/vnd.google-apps.') && parent.appProperties.trip === tags.trip &&
        (tags.kind === 'operation' ? parent.appProperties.kind === 'operations' && value.mimeType === 'application/json' :
          tags.kind === 'asset' && parent.appProperties.kind === 'documents'), 403, 'outsideArchive');
    }
    return { id: value.id, name: value.name, mimeType: value.mimeType, parents: value.parents, appProperties: tags };
  }
  return { file, allowed, metadata };
}

function respond(answer, origin) {
  const headers = new Headers(answer.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Vary', 'Origin');
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, Content-Range, X-Upload-Content-Type, X-Upload-Content-Length');
    headers.set('Access-Control-Expose-Headers', 'Location, Range, Content-Length');
  }
  return new Response(answer.body, { status: answer.status, headers });
}

export function createGateway(env, fetcher = fetch) {
  const root = env.GOOGLE_ARCHIVE_ID;
  const origin = env.APP_ORIGIN;
  check(resourceId(root) && resourceId(env.GOOGLE_ACCOUNT_ID) && origin && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET &&
    env.GOOGLE_REFRESH_TOKEN, 503, 'gatewayNotConfigured');
  const auth = security(env);
  const google = googleClient(env, fetcher);

  async function upload(request, url, archive, device) {
    if (request.method === 'POST' && url.searchParams.get('uploadType') === 'resumable') {
      const meta = await archive.metadata(parseJson(await boundedBody(request, metadataSize)), false);
      const length = request.headers.get('X-Upload-Content-Length');
      const size = Number(length);
      check(/^\d+$/.test(length ?? '') && Number.isSafeInteger(size) && size > 0 &&
        (meta.appProperties.kind !== 'operation' || size <= operationSize) && request.headers.get('X-Upload-Content-Type') === meta.mimeType);
      const response = await google.send(uploadPath, { query: { uploadType: 'resumable', fields }, method: 'POST', json: meta,
        headers: { 'X-Upload-Content-Length': length, 'X-Upload-Content-Type': meta.mimeType } });
      const location = response.headers.get('Location');
      const target = location && new URL(location);
      check(target && target.origin === googleOrigin && target.pathname === uploadPath && target.searchParams.has('upload_id'), 502, 'googleUploadInvalid');
      const ticket = await auth.seal({ location, size, mime: meta.mimeType, id: meta.id, until: Date.now() + 24 * 60 * 60 * 1000 }, device);
      return new Response(null, { headers: { Location: googleOrigin + uploadPath + '?ithaca_ticket=' + ticket } });
    }
    if (request.method === 'POST' && url.searchParams.get('uploadType') === 'multipart') {
      const type = request.headers.get('Content-Type');
      const boundary = /^multipart\/related; boundary=(ithaca-[A-Za-z0-9_-]{1,160})$/.exec(type ?? '')?.[1];
      check(boundary);
      const input = new TextDecoder().decode(await boundedBody(request, metadataSize));
      const first = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n';
      const middle = '\r\n--' + boundary + '\r\nContent-Type: ';
      check(input.startsWith(first));
      const body = input.slice(first.length).split(middle);
      check(body.length === 2);
      const meta = await archive.metadata(parseJson(new TextEncoder().encode(body[0])), false);
      const last = meta.mimeType + '\r\n\r\n\r\n--' + boundary + '--\r\n';
      check(meta.appProperties.kind === 'asset' && body[1] === last);
      return jsonify(await (await google.send(uploadPath, { query: { uploadType: 'multipart', fields }, method: 'POST',
        body: first + JSON.stringify(meta) + middle + last, headers: { 'Content-Type': type } })).json());
    }
    check(request.method === 'PUT', 404, 'unsupportedOperation');
    const ticket = await auth.unseal(url.searchParams.get('ithaca_ticket'), device);
    const range = request.headers.get('Content-Range');
    const probe = range === 'bytes */' + ticket.size;
    const chunk = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range ?? '');
    check(probe || chunk && Number(chunk[3]) === ticket.size && Number(chunk[2]) < ticket.size &&
      Number(chunk[2]) >= Number(chunk[1]) && Number(chunk[2]) - Number(chunk[1]) < chunkSize);
    const bytes = await boundedBody(request, probe ? 0 : chunkSize);
    check(probe ? bytes.length === 0 : bytes.length === Number(chunk[2]) - Number(chunk[1]) + 1 &&
      request.headers.get('Content-Type') === ticket.mime);
    const headers = { 'Content-Range': range, ...(probe ? {} : { 'Content-Type': ticket.mime }) };
    const response = await google.send(ticket.location, { method: 'PUT', body: bytes, headers, allowed: [308] });
    if (response.status === 308) {
      const acknowledged = response.headers.get('Range');
      return new Response(null, { status: 308, headers: acknowledged ? { Range: acknowledged } : {} });
    }
    const result = await response.json();
    check(result.id === ticket.id, 502, 'googleUploadInvalid');
    return jsonify(result);
  }

  async function route(request, url) {
    const method = request.method;
    const path = url.pathname.substring(3);
    const archive = validatedArchive(google, root);
    if (method === 'POST' && path === '/pair') {
      const input = parseJson(await boundedBody(request, 1024));
      const token = await auth.pair(input?.code);
      const { user, storageQuota } = await google.identity();
      await archive.file(root);
      return jsonify({ token, root, account: { id: user.permissionId, email: user.emailAddress ?? '' }, storageQuota });
    }
    const device = await auth.authenticate(request.headers.get('Authorization'));
    if (path === uploadPath) return upload(request, url, archive, device);
    if (path === '/drive/v3/files/generateIds' && method === 'GET') {
      return jsonify(await google.read(path, { count: 1, space: 'drive' }));
    }
    if (path === '/drive/v3/changes/startPageToken' && method === 'GET') return jsonify(await google.read(path));
    if (path === '/drive/v3/changes' && method === 'GET') {
      const data = await google.read(path, { pageToken: pointer(url.searchParams, 'pageToken', true), pageSize, spaces: 'drive',
        includeRemoved: false, fields: 'nextPageToken,newStartPageToken,changes(removed,fileId,file(' + fields + '))' });
      const changes = [];
      for (const change of data.changes ?? []) if (!change.removed && await archive.allowed(change.file)) changes.push(change);
      return jsonify({ ...data, changes });
    }
    if (path === '/drive/v3/files' && method === 'GET') {
      const { q, parent } = archiveQuery(url.searchParams.get('q'), root);
      if (parent) await archive.file(parent);
      const data = await google.read(path, { q, pageSize, spaces: 'drive', pageToken: pointer(url.searchParams, 'pageToken'),
        fields: 'nextPageToken,files(' + fields + ')' });
      const files = [];
      for (const file of data.files ?? []) if (await archive.allowed(file)) files.push(file);
      return jsonify({ ...data, files });
    }
    if (path === '/drive/v3/files' && method === 'POST') {
      const meta = await archive.metadata(parseJson(await boundedBody(request, metadataSize)), true);
      return jsonify(await (await google.send(path, { query: { fields }, method, json: meta })).json());
    }
    const id = /^\/drive\/v3\/files\/([A-Za-z0-9_-]{1,160})$/.exec(path)?.[1];
    check(id && ['GET', 'PATCH'].includes(method), 404, 'unsupportedOperation');
    const file = await archive.file(id);
    if (method === 'GET' && url.searchParams.get('alt') === 'media') {
      check(['asset', 'operation'].includes(file.appProperties.kind), 404, 'unsupportedOperation');
      const answer = await google.send(path, { query: { alt: 'media' } });
      const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
      const length = answer.headers.get('Content-Length');
      if (length) headers.set('Content-Length', length);
      return new Response(answer.body, { headers });
    }
    if (method === 'GET') return jsonify(file);
    const update = parseJson(await boundedBody(request, metadataSize));
    if (file.appProperties.kind === 'trip' && Object.keys(update ?? {}).length === 1 && isName(update.name) && !url.searchParams.has('addParents')) {
      return jsonify(await (await google.send(path, { query: { fields }, method, json: { name: update.name } })).json());
    }
    const from = url.searchParams.get('removeParents');
    const to = url.searchParams.get('addParents');
    check(file.appProperties.kind === 'asset' && resourceId(from) && resourceId(to) && file.parents?.includes(from) &&
      Object.keys(update ?? {}).length === 0, 403, 'unsupportedOperation');
    const [source, target] = await Promise.all([archive.file(from), archive.file(to)]);
    check(source.appProperties.kind === 'images' && target.appProperties.kind === 'documents' &&
      source.appProperties.trip === file.appProperties.trip && target.appProperties.trip === file.appProperties.trip, 403, 'outsideArchive');
    return jsonify(await (await google.send(path, { query: { fields, addParents: to, removeParents: from }, method, json: {} })).json());
  }

  return async request => {
    const acceptedOrigin = request.headers.get('Origin') === origin ? origin : null;
    try {
      check(acceptedOrigin, 403, 'originNotAllowed');
      const url = new URL(request.url);
      check(url.pathname.startsWith('/v1/'), 404, 'unsupportedOperation');
      const answer = request.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await route(request, url);
      return respond(answer, acceptedOrigin);
    } catch (error) {
      const { status, reason } = error instanceof GatewayError ? error : { status: 502, reason: 'gatewayFailure' };
      return respond(jsonify({ error: { errors: [{ reason }] } }, status), acceptedOrigin);
    }
  };
}

let gateway;
export default {
  fetch(request, env) {
    try { gateway ??= createGateway(env); return gateway(request); }
    catch {
      const origin = request.headers.get('Origin') === env.APP_ORIGIN ? env.APP_ORIGIN : null;
      return respond(jsonify({ error: { errors: [{ reason: 'gatewayNotConfigured' }] } }, 503), origin);
    }
  }
};
