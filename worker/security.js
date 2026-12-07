export class GatewayError extends Error {
  constructor(status, reason) {
    super(reason);
    this.status = status;
    this.reason = reason;
  }
}

export function check(value, status = 400, reason = 'invalidRequest') {
  if (!value) throw new GatewayError(status, reason);
}

const encode = value => new TextEncoder().encode(value);
const decode = value => new TextDecoder().decode(value);
const b64 = value => btoa(String.fromCharCode(...new Uint8Array(value))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const unb64 = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
const hexBytes = value => Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));

export const resourceId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
export const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function security(env) {
  check(sha256(env.ITHACA_PAIRING_HASH) && sha256(env.ITHACA_DEVICE_KEY), 503, 'gatewayNotConfigured');
  const pairingHash = hexBytes(env.ITHACA_PAIRING_HASH);
  const scope = env.APP_ORIGIN + '\n' + env.GOOGLE_ARCHIVE_ID + '\n' + env.GOOGLE_ACCOUNT_ID;
  const signing = crypto.subtle.importKey('raw', hexBytes(env.ITHACA_DEVICE_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const sealing = crypto.subtle.digest('SHA-256', encode('ithaca upload ticket v1\n' + env.ITHACA_DEVICE_KEY)).then(raw =>
    crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
  const signature = nonce => encode('ithaca device v1\n' + scope + '\n' + nonce);
  const aad = session => encode(scope + '\n' + session);
  return {
    async pair(code) {
      check(typeof code === 'string' && /^[A-Za-z0-9_-]{43}$/.test(code), 401, 'invalidPairingCode');
      const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', encode(code)));
      let difference = 0;
      for (let i = 0; i < pairingHash.length; i++) difference |= pairingHash[i] ^ actual[i];
      check(difference === 0, 401, 'invalidPairingCode');
      const nonce = b64(crypto.getRandomValues(new Uint8Array(32)));
      return nonce + '.' + b64(await crypto.subtle.sign('HMAC', await signing, signature(nonce)));
    },
    async authenticate(header) {
      const matches = /^Bearer ([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(header ?? '');
      check(matches && await crypto.subtle.verify('HMAC', await signing, unb64(matches[2]), signature(matches[1])), 401, 'deviceNotAuthorized');
      return matches[1];
    },
    async seal(payload, session) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(session) }, await sealing, encode(JSON.stringify(payload)));
      return b64(iv) + '.' + b64(ciphertext);
    },
    async unseal(value, session) {
      const parts = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{24,8192})$/.exec(value ?? '');
      check(parts, 404, 'uploadSessionInvalid');
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(parts[1]), additionalData: aad(session) }, await sealing, unb64(parts[2]));
        const payload = JSON.parse(decode(plain));
        if (payload.until > Date.now()) return payload;
      } catch { /* Invalid, expired or issued to a different device. */ }
      throw new GatewayError(404, 'uploadSessionInvalid');
    }
  };
}

export async function boundedBody(request, limit) {
  const length = request.headers.get('Content-Length');
  check(length === null || /^\d+$/.test(length) && Number(length) <= limit, 413, 'requestTooLarge');
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const parts = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw new GatewayError(413, 'requestTooLarge'); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}

export function parseJson(bytes) {
  try { return JSON.parse(decode(bytes)); }
  catch { throw new GatewayError(400, 'invalidJson'); }
}
