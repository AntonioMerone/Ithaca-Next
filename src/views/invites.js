import { tripPath } from '../router.js';
import { action, confirmAction, dialog, el, field, form, input, muted, nav, submit, title, toolbar } from '../ui.js';

export function invitationView(ctx) {
  const token = ctx.route.query.get('token');
  const accept = form(async () => {
    const id = await ctx.sync.join(token);
    await ctx.refresh();
    const imported = ctx.snapshot.trips.some(trip => trip.id === id);
    ctx.clean();
    ctx.go(imported ? tripPath(id) : '/', { replace: true, reset: true });
    ctx.toast(imported ? 'Viaggio condiviso aggiunto.' : 'Invito accettato. Il viaggio apparirà appena termina la sincronizzazione.');
  }, muted('Accetta l’invito per aggiungere il viaggio e collaborare.'), toolbar(
    submit('Accetta viaggio'), nav('Annulla', '/', { class: 'button secondary' })));
  ctx.watchForm(accept);
  return ['Invito a un viaggio', el('div', { class: 'stack narrow' }, title('Invito a un viaggio'),
    el('div', { class: 'panel section-panel' }, accept))];
}

export function shareTrip(ctx, trip) {
  const content = el('div', { class: 'stack' }, muted('Verifica del link…'));
  const box = dialog('Condividi viaggio', content);
  box.addEventListener('close', () => { if (ctx.active()) ctx.redraw(); }, { once: true });
  async function manage(method) {
    try { render(await ctx.sync.invitation(trip.id, method)); }
    catch (error) {
      if (box.open) content.replaceChildren(el('p', { class: 'form-error', role: 'alert' }, error.message),
        action('Riprova', () => manage(method)));
    }
  }
  function render(invite) {
    if (!box.open) return;
    let url;
    if (invite?.token) {
      url = new URL('./', location.href);
      url.hash = 'invite=' + invite.token;
    }
    const link = url && input('link', url.href, { readonly: true });
    content.replaceChildren(...[muted('Chi possiede il link può modificare il viaggio e inoltrare l’invito.'),
      invite && !url && muted('Il link attivo è stato generato su un altro dispositivo.'),
      link && field('Link di invito', link),
      url && toolbar(action('Copia link', async () => {
        try { await navigator.clipboard.writeText(url.href); ctx.toast('Link copiato.'); }
        catch { link.focus(); link.select(); }
      }), navigator.share && action('Condividi link', async () => {
        try { await navigator.share({ title: trip.name, url: url.href }); }
        catch (error) { if (error.name !== 'AbortError') ctx.toast('Condivisione non riuscita. Puoi copiare il link.'); }
      })),
      toolbar(action(invite ? 'Genera nuovo link' : 'Genera link', async () => {
        if (!invite || await confirmAction('Generare un nuovo link?', 'Il link attuale e gli accessi associati saranno revocati.', 'Genera nuovo link')) {
          content.replaceChildren(muted('Creazione del link…'));
          await manage('POST');
        }
      }, { class: 'primary' }), invite && action('Revoca accessi', async () => {
        if (await confirmAction('Revocare gli accessi?', 'Gli invitati perderanno l’accesso remoto. Le copie già scaricate resteranno sui dispositivi.', 'Revoca accessi')) {
          content.replaceChildren(muted('Revoca in corso…'));
          await manage('DELETE');
        }
      }, { class: 'plain danger' }))].filter(Boolean));
  }
  return manage('GET');
}
