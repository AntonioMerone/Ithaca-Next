import { expenseTotals, formatMoney, payment } from '../money.js';
import { defaultCurrency } from '../preferences.js';
import { el, action, nav, title, sectionTitle, muted, empty, list, line, chips, toolbar, join } from '../ui.js';
import { infoUrl, newInfo } from './trips.js';
import { editCost } from './items.js';

const filters = [['all', 'Tutti'], ['due', 'Da pagare'], ['paid', 'Pagati'], ['unknown', 'Pagamento non indicato']];
const shownBy = (row, filter) => filter === 'all' || filter === 'due' && payment(row.cost).due > 0 ||
  filter === 'paid' && payment(row.cost).state === 'paid' || filter === 'unknown' && payment(row.cost).state === 'unknown';

export function expenses(ctx) {
  const items = ctx.data.items.filter(row => row.cost);
  const totals = expenseTotals(items);
  const codes = [...totals.keys()].sort();
  const preferred = ctx.route.query.get('currency') || defaultCurrency();
  const code = totals.has(preferred) ? preferred : codes[0];
  const stats = totals.get(code);
  const heading = title('Spese', ctx.trip.name);
  const add = nav('Aggiungi spesa', newInfo(ctx.trip.id, { field: 'cost' }), { class: 'button primary', icon: 'plus' });
  if (!stats) return ['Spese', el('div', { class: 'stack' }, heading, empty('Nessuna spesa registrata', 'Aggiungi un costo a qualsiasi informazione del viaggio.', add, 'wallet'))];
  const rows = items.filter(row => row.cost.currency === code);
  const active = ctx.route.query.get('filter') || 'all';
  const selection = rows.filter(row => shownBy(row, active));
  const money = value => formatMoney(value, code);
  const stat = (name, value, primary) => el('div', { class: 'stat panel' + (primary ? ' stat-primary' : '') }, el('span', {}, name), el('strong', {}, money(value)));
  return ['Spese', el('div', { class: 'stack' }, heading,
    codes.length > 1 && chips('Valuta', codes.map(value => [value, value]), code, currency => { ctx.query({ currency }); ctx.redraw(); }),
    el('div', { class: 'expense-stats' }, stat('Totale registrato', stats.total, true), stat('Pagato', stats.paid),
      stat('Residuo noto da pagare', stats.due), stat('Pagamento non indicato', stats.unknown)),
    el('section', { class: 'panel section-panel' }, sectionTitle('Per categoria', el('span', { class: 'currency-label' }, code)),
      [...stats.categories].sort((a, b) => a[1] > b[1] ? -1 : a[1] < b[1] ? 1 : 0).map(([id, value]) => {
        const category = ctx.data.category(id);
        const label = category?.isGeneral ? 'Altro' : category?.name ?? 'Altro';
        const percentage = stats.total ? Number(value * 10_000n / stats.total) / 100 : 0;
        return el('div', { class: 'category-total ' + (category?.color ?? '') },
          el('div', {}, el('strong', {}, label), el('span', {}, money(value))),
          el('progress', { max: 100, value: percentage, 'aria-label': label + ' sul totale' }));
      })),
    el('section', { class: 'stack small-gap' }, sectionTitle('Movimenti'),
      chips('Stato del pagamento', filters.map(([key, label]) => [key, label + ' (' + rows.filter(row => shownBy(row, key)).length + ')']),
        active, filter => { ctx.query({ filter }); ctx.redraw(); }),
      selection.length ? list(selection.map(item => {
        const state = payment(item.cost);
        return line(item.title, join(ctx.data.category(item.categoryId)?.name, state.label, state.state === 'partial' ? 'Residuo ' + money(state.due) : ''),
          infoUrl(ctx.trip.id, item.id), { amount: money(item.cost.amount), after: editButton(ctx, item) });
      })) : empty('Nessun movimento con questo filtro')),
    toolbar(add))];
}

function editButton(ctx, item) {
  return action(null, () => editCost(ctx, item), { class: 'icon-button', icon: 'edit', ariaLabel: 'Modifica costo di ' + item.title, title: 'Modifica costo' });
}
