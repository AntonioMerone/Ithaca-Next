import { config } from './config.js';

let loading;
export function loadIdentity() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    let timer;
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error('Google Identity Services non disponibile. Riprova con una connessione attiva.'));
    };
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      if (globalThis.google?.accounts?.oauth2) resolve();
      else fail();
    };
    script.onerror = fail;
    timer = setTimeout(fail, 15_000);
    document.head.append(script);
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}

// Called directly from a click once GIS is loaded, so the browser can open its popup.
export function requestDriveToken(options = {}) {
  const oauth = globalThis.google?.accounts?.oauth2;
  if (!oauth) return Promise.reject(new Error('Google non è ancora pronto.'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Autorizzazione Google scaduta. Riprova il collegamento.')), 120_000);
    const deny = error => { clearTimeout(timer); reject(error); };
    try {
      const client = oauth.initTokenClient({
        client_id: config.clientId,
        scope: config.scope,
        include_granted_scopes: false,
        callback(response) {
          clearTimeout(timer);
          const scopes = String(response.scope || '').split(/\s+/).filter(Boolean);
          const lifetime = Number(response.expires_in);
          if (response.error || !response.access_token || !scopes.includes(config.scope) || scopes.some(scope => scope !== config.scope) ||
              !Number.isFinite(lifetime) || lifetime <= 0) {
            reject(new Error('Google non ha concesso l’accesso richiesto ai file di Ithaca.'));
            return;
          }
          resolve({ token: response.access_token, expires: Date.now() + lifetime * 1000 });
        },
        error_callback(error) {
          deny(new Error(error.type === 'popup_failed_to_open'
            ? 'Google non ha potuto aprire il popup. Abilita i popup per Ithaca e riprova.'
            : 'Autorizzazione Google interrotta. Puoi riprovare dalle Impostazioni.'));
        }
      });
      client.requestAccessToken({ prompt: options.hint ? '' : 'select_account', ...(options.hint ? { login_hint: options.hint } : {}) });
    } catch (error) { deny(error); }
  });
}
