const status = document.querySelector('#startup-status') ?? document.querySelector('#main > p');
const root = document.documentElement;

const descriptions = {
  modules: 'caricamento dei moduli',
  indexeddb: 'apertura di IndexedDB',
  migration: 'migrazione di IndexedDB',
  blocked: 'attesa delle altre schede',
  snapshot: 'lettura dei viaggi',
  render: 'apertura dell’interfaccia'
};

function phase(name, details) {
  root.dataset.ithacaStartup = name;
  if (details) console.info('[Ithaca avvio]', name, details);
}

function diagnostic(text) {
  if (!status?.isConnected) return;
  status.textContent = text;
  if (status.nextElementSibling) return;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'button secondary';
  retry.textContent = 'Ricarica Ithaca';
  retry.addEventListener('click', () => location.reload());
  status.after(retry);
}

phase('modules');
const timer = setTimeout(() => {
  const current = root.dataset.ithacaStartup;
  console.warn('[Ithaca avvio] Attesa prolungata', current);
  diagnostic('Avvio ancora in corso · ' + descriptions[current] + '.');
}, 12_000);

import('./application.js').then(({ start }) => start(phase)).catch(error => {
  const current = root.dataset.ithacaStartup;
  console.warn('[Ithaca avvio] Avvio non riuscito', current, error?.name, error?.message);
  phase('failed');
  diagnostic('Ithaca non riesce a completare il caricamento. Riprova a ricaricare la pagina.');
}).finally(() => clearTimeout(timer));
