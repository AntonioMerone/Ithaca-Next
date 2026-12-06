import { el, action } from './ui.js';

export function setupPwa({ banner, dirty, redraw, toast }) {
  let prompt;
  let registration;
  let waiting;
  let applying = false;
  let timeout;
  const canInstall = () => Boolean(prompt);
  addEventListener('beforeinstallprompt', event => { event.preventDefault(); prompt = event; redraw(); });
  addEventListener('appinstalled', () => { prompt = undefined; redraw(); });
  async function install() {
    if (!prompt) return;
    try { await prompt.prompt(); }
    catch { toast('L’installazione è disponibile dal menu del browser.'); }
    finally { prompt = undefined; redraw(); }
  }
  function show() {
    if (!waiting) { banner.replaceChildren(); return; }
    const unsafe = dirty();
    banner.replaceChildren(el('div', { class: 'update-banner' }, el('span', {}, unsafe ?
      'Nuova versione disponibile. Salva o chiudi l’editor per aggiornare.' : 'Nuova versione di Ithaca disponibile.'),
    action(applying ? 'Aggiornamento…' : 'Aggiorna', () => {
      if (dirty() || applying || !waiting) return;
      applying = true;
      show();
      waiting.postMessage({ type: 'ITHACA_ACTIVATE' });
      timeout = setTimeout(() => {
        applying = false;
        waiting = registration?.waiting;
        show();
        toast('Aggiornamento ancora in corso. Riprova quando la nuova versione è pronta.');
      }, 12_000);
    }, { class: 'secondary', disabled: unsafe || applying })));
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (applying) { clearTimeout(timeout); location.reload(); }
      else { waiting = registration?.waiting; show(); }
    });
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(reg => {
      registration = reg;
      waiting = reg.waiting;
      show();
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            waiting = worker;
            show();
          }
        });
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(() => {});
      });
    }).catch(() => toast('La preparazione per l’uso offline non è riuscita. Riprova aprendo Ithaca con una connessione.'));
  }
  return { canInstall, install, show, applying: () => applying };
}
