import { tripPath } from '../router.js';
import { driveFolderURL, invitationResource, invitationURL } from '../sync/sharing.js';
import { action, confirmAction, dialog, el, field, form, input, muted, nav, submit, title, toolbar } from '../ui.js';

export function invitationView(ctx) {
  const heading = title('Invito a un viaggio');
  const home = nav('Torna ai viaggi', '/', { class: 'button secondary' });
  if (ctx.route.query.has('legacy') || ctx.route.query.has('token')) {
    return ['Invito a un viaggio', el('div', { class: 'stack narrow' }, heading,
      el('div', { class: 'panel section-panel' }, muted('Questo invito appartiene a Ithaca 2.2. Chiedi al proprietario il nuovo link Google Drive.'), home))];
  }
  let resource;
  try { resource = invitationResource(ctx.route.query); }
  catch (error) {
    return ['Invito a un viaggio', el('div', { class: 'stack narrow' }, heading,
      el('div', { class: 'panel section-panel' }, muted(error.message), home))];
  }
  const primary = submit('Collega Google Drive');
  const account = muted('');
  const details = el('div', { class: 'stack small-gap' });
  let ready = false;
  const accessError = el('p', { class: 'form-error', role: 'alert', hidden: true });
  async function connect(switchAccount = false) {
    accessError.hidden = true;
    if (ready) return ctx.sync.connect({ switchAccount });
    await ctx.sync.prepare();
    ready = true;
    update(ctx.sync.current);
    return false;
  }
  async function join(selected) {
    const id = await ctx.sync.join(selected);
    await ctx.refresh();
    const imported = ctx.snapshot.trips.some(trip => trip.id === id);
    ctx.clean();
    ctx.go(imported ? tripPath(id) : '/', { replace: true, reset: true });
    ctx.toast(imported ? 'Viaggio condiviso aggiunto.' : 'Invito accettato. Il viaggio apparirà appena termina la sincronizzazione.');
  }
  const accept = form(async () => {
    if (!ctx.sync.current.authorized) await connect();
    else await join(resource);
  }, muted('Collega il tuo account Google e accetta il viaggio con il permesso Editor.'), account,
  toolbar(primary, home), accessError, details);
  ctx.watchForm(accept);
  function update(status) {
    primary.textContent = status.authorized ? 'Accetta viaggio' : 'Collega Google Drive';
    primary.disabled = !status.online || !status.authorized && !ready;
    account.textContent = status.authorized ? status.selectedAccount?.email ?? '' : (status.error ?? '');
    details.replaceChildren(toolbar(
      el('a', { class: 'button secondary', href: driveFolderURL(resource.id, resource.resourceKey), target: '_blank', rel: 'noopener noreferrer' }, 'Apri cartella in Google Drive'),
      status.authorized && action('Cambia account', () => ctx.run(() => connect(true))),
      status.pickerConfigured && status.authorized && action('Autorizza con Google Picker', () => ctx.run(async () => {
        const picked = await ctx.sync.pickFolder(resource.id);
        if (picked) await join({ ...resource, resourceKey: picked.resourceKey ?? resource.resourceKey });
      })),
      status.pickerConfigured && status.authorized && action('Autorizza contenuti in Picker', () => ctx.run(async () => {
        if (await ctx.sync.authorizeContents(resource.id)) await join(resource);
      }))));
  }
  ctx.cleanup(ctx.sync.subscribe(update));
  if (ctx.sync.current.online) ctx.sync.prepare().then(() => { ready = true; if (ctx.active()) update(ctx.sync.current); }).catch(error => {
    if (ctx.active()) { accessError.textContent = error.message; accessError.hidden = false; primary.disabled = false; }
  });
  return ['Invito a un viaggio', el('div', { class: 'stack narrow' }, heading, el('div', { class: 'panel section-panel' }, accept))];
}

export async function shareTrip(ctx, trip) {
  const status = await ctx.sync.refresh();
  if (!ctx.active()) return;
  const driveSettings = '/settings/drive';
  const openDrive = message => { ctx.go(driveSettings); ctx.toast(message); };
  if (!status.online) { ctx.toast('Torna online per condividere il viaggio.'); return; }
  if (!status.authorized) {
    openDrive(status.reconnectRequired ? 'Ricollega Google Drive per condividere il viaggio.' : 'Collega Google Drive per condividere il viaggio.');
    return;
  }
  const guest = ctx.sync.guest(trip.id);
  if (guest) {
    ctx.toast('Solo il proprietario Drive può gestire il link del viaggio.');
    return;
  }
  if (!ctx.sync.canShare(trip.id)) {
    const owner = status.assignments[trip.id];
    const message = owner && owner !== status.selectedAccount?.id ? 'Seleziona l’account Google associato al viaggio.'
      : status.imports.includes(trip.id) ? 'Includi il viaggio importato nell’archivio ITHACA per condividerlo.'
      : !status.binding?.enabled ? 'Verifica l’accesso all’archivio ITHACA per condividere il viaggio.'
      : 'Il viaggio deve essere associato all’archivio ITHACA prima di poterlo condividere.';
    openDrive(message);
    return;
  }
  const content = el('div', { class: 'stack' }, muted('Verifica del link…'));
  const box = dialog('Condividi viaggio', content);
  let current;
  box.addEventListener('close', () => { if (ctx.active()) ctx.redraw(); }, { once: true });
  async function manage(method) {
    try { current = await ctx.sync.invitation(trip.id, method); render(current); }
    catch (error) {
      if (error.status === 401) {
        ctx.sync.report(error);
        if (box.open) content.replaceChildren(action('Ricollega Google Drive', () => {
          box.close();
          openDrive('Ricollega Google Drive per condividere il viaggio.');
        }, { class: 'primary' }));
        return;
      }
      if (current) render(current, error.message);
      else if (box.open) content.replaceChildren(el('p', { class: 'form-error', role: 'alert' }, error.message),
        action('Riprova', () => manage(method)));
    }
  }
  function render(invite, error) {
    if (!box.open) return;
    const url = invite && invitationURL(location.href, invite);
    const link = url && input('link', url, { readonly: true });
    content.replaceChildren(...[error && el('p', { class: 'form-error', role: 'alert' }, error),
      muted(invite?.active ? 'Chi riceve il link e accede con Google ottiene il permesso Editor per questo viaggio. Può modificare note, itinerario, spese e documenti e inoltrare il link.' :
        'Per un invito nominativo, assegna il permesso Editor sulla cartella in Google Drive e invia il link Ithaca.'),
      link && field('Link di invito', link),
      url && toolbar(action('Copia link', async () => {
        try { await navigator.clipboard.writeText(url); ctx.toast('Link copiato.'); }
        catch { link.focus(); link.select(); ctx.toast('Link selezionato. Copialo dal dispositivo.'); }
      }), navigator.share && action('Condividi link', async () => {
        try { await navigator.share({ title: trip.name, url }); }
        catch (error) { if (error.name !== 'AbortError') ctx.toast('Condivisione non riuscita. Puoi copiare il link.'); }
      })),
      toolbar(invite && !invite.active && el('a', { class: 'button secondary', href: driveFolderURL(invite.folder, invite.resourceKey),
        target: '_blank', rel: 'noopener noreferrer' }, 'Gestisci permessi in Google Drive'),
      !invite?.active && action('Genera link', async () => {
        if (await confirmAction('Consentire la modifica tramite link?', 'Google Drive concederà il permesso Editor sulla cartella di questo viaggio a chi possiede il link.', 'Consenti modifica', false)) {
          content.replaceChildren(muted('Creazione del link…'));
          await manage('POST');
        }
      }, { class: 'primary' }), invite?.active && action('Revoca accessi', async () => {
        if (await confirmAction('Revocare gli accessi?', 'Il permesso tramite link verrà rimosso. I permessi nominativi e le copie già scaricate resteranno disponibili.', 'Revoca accessi')) {
          content.replaceChildren(muted('Revoca in corso…'));
          await manage('DELETE');
        }
      }, { class: 'plain danger' }))].filter(Boolean));
  }
  return manage('GET');
}
