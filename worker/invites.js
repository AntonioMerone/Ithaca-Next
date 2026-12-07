import { check } from './security.js';

const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

async function digest(token) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function invites(db) {
  function statement(sql) {
    check(db, 503, 'invitationsUnavailable');
    return db.prepare(sql);
  }
  return {
    async lookup(token) {
      check(typeof token === 'string' && tokenFormat.test(token), 401, 'inviteRevoked');
      const hash = await digest(token);
      const row = await statement('SELECT trip, folder FROM trip_invites WHERE token_hash = ?').bind(hash).first();
      check(row, 401, 'inviteRevoked');
      return row;
    },
    async active(trip) {
      const row = await statement('SELECT token_hash FROM trip_invites WHERE trip = ?').bind(trip).first();
      return row ? { active: true, revision: row.token_hash.slice(0, 16) } : { active: false };
    },
    async list() {
      const { results } = await statement('SELECT trip, substr(token_hash, 1, 16) AS revision FROM trip_invites').all();
      return results;
    },
    async create(trip, folder) {
      const token = randomToken();
      const hash = await digest(token);
      await statement(`INSERT INTO trip_invites (trip, folder, token_hash) VALUES (?, ?, ?)
        ON CONFLICT(trip) DO UPDATE SET folder = excluded.folder, token_hash = excluded.token_hash`)
        .bind(trip, folder, hash).run();
      return { token, revision: hash.slice(0, 16) };
    },
    async revoke(trip) {
      await statement('DELETE FROM trip_invites WHERE trip = ?').bind(trip).run();
    }
  };
}
