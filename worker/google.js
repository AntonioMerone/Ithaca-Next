import { GatewayError, check } from './security.js';

export const googleOrigin = 'https://www.googleapis.com';
export const uploadPath = '/upload/drive/v3/files';
export const folderMime = 'application/vnd.google-apps.folder';
export const fields = 'id,name,mimeType,parents,appProperties,size,trashed,sha256Checksum';
const driveScope = 'https://www.googleapis.com/auth/drive.file';

export function googleClient(env, fetcher) {
  let current;
  let renewing;

  function token() {
    if (current?.until > Date.now()) return Promise.resolve(current);
    renewing ??= (async () => {
      const body = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: 'refresh_token' }).toString();
      let answer;
      try {
        answer = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'manual',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      } catch { throw new GatewayError(503, 'googleOAuthConnectionFailed'); }
      const details = await answer.json().catch(() => null);
      check(details, 503, 'googleOAuthInvalidResponse');
      if (!answer.ok) throw new GatewayError(503, answer.status < 500 && answer.status !== 429 ? 'administratorAuthorizationRequired' : 'googleOAuthUnavailable');
      const scope = details.scope?.split(/\s+/).filter(Boolean);
      const lifetime = Number(details.expires_in);
      check(typeof details.access_token === 'string' && details.access_token && Number.isFinite(lifetime) && lifetime > 0 &&
        (!scope || scope.length === 1 && scope[0] === driveScope), 503, 'administratorAuthorizationRequired');
      let about;
      try {
        about = await fetcher(googleOrigin + '/drive/v3/about?fields=user(permissionId,emailAddress),storageQuota(limit,usage)',
          { redirect: 'manual', headers: { Authorization: 'Bearer ' + details.access_token } });
      } catch { throw new GatewayError(503, 'googleIdentityConnectionFailed'); }
      check(about.ok, 503, about.status === 401 ? 'administratorAuthorizationRequired' : 'googleIdentityUnavailable');
      const identity = await about.json().catch(() => null);
      check(identity, 503, 'googleIdentityInvalidResponse');
      check(identity.user?.permissionId === env.GOOGLE_ACCOUNT_ID, 503, 'googleAccountMismatch');
      current = { access: details.access_token, until: Date.now() + Math.max(0, lifetime - 60) * 1000, identity };
      return current;
    })().catch(error => { throw error instanceof GatewayError ? error : new GatewayError(503, 'googleUnavailable'); })
      .finally(() => { renewing = undefined; });
    return renewing;
  }

  async function send(path, { query = {}, method = 'GET', body, json, headers = {}, allowed = [] } = {}) {
    const url = new URL(path, googleOrigin);
    check(url.origin === googleOrigin, 502, 'googleUnavailable');
    for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, value);
    const upstream = async authorization => {
      try {
        return await fetcher(url, { method, redirect: 'manual', headers: { ...headers,
          ...(json === undefined ? {} : { 'Content-Type': 'application/json' }), Authorization: 'Bearer ' + authorization.access },
        body: json === undefined ? body : JSON.stringify(json) });
      } catch { throw new GatewayError(503, 'googleUnavailable'); }
    };
    const first = await token();
    let response = await upstream(first);
    if (response.status === 401) {
      if (current === first) current = undefined;
      response = await upstream(await token());
      check(response.status !== 401, 503, 'administratorAuthorizationRequired');
    }
    if (response.ok || allowed.includes(response.status)) return response;
    const detail = await response.json().catch(() => null);
    const reason = detail?.error?.errors?.[0]?.reason;
    throw new GatewayError(response.status >= 400 && response.status <= 599 ? response.status : 502,
      typeof reason === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(reason) ? reason : 'googleDriveError');
  }

  return { send, async identity() { return (await token()).identity; }, async read(path, query) { return (await send(path, { query })).json(); } };
}
