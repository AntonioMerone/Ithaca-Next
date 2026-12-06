export const commonCurrencies = ['EUR', 'USD', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'CNY', 'KRW', 'THB', 'INR', 'BRL', 'ARS', 'CLP', 'PEN', 'MXN', 'VND', 'IDR', 'KWD', 'BHD'];
// ISO 4217 / SIX List One, 2026-09-17. Codes without a numeric minor unit
// are omitted. Retired codes retained for historical costs are listed below.
const iso = new Map([
  [0, 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'],
  [2, 'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CNY COP COU CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD USN UYU UZS VED VES WST XAD XCD XCG YER ZAR ZMW ZWG'],
  [3, 'BHD IQD JOD KWD LYD OMR TND'],
  [4, 'CLF UYW']
].flatMap(([digits, codes]) => codes.split(' ').map(code => [code, digits])));
for (const code of ['ANG', 'BGN', 'HRK', 'SLL', 'ZWL']) iso.set(code, 2);
export const currencies = [...iso.keys()].sort();
export const validCurrency = code => iso.has(code);
export const currencyDigits = code => iso.get(code);

export function parseMinor(value, code) {
  if (!validCurrency(code)) throw new Error('Scegli una valuta valida.');
  const digits = currencyDigits(code);
  const text = String(value).trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) throw new Error('Inserisci un importo positivo o zero, senza separatori delle migliaia.');
  const [whole, fraction = ''] = text.split(/[.,]/);
  if (fraction.length > digits) throw new Error(code + ' ammette ' + digits + ' cifre decimali.');
  const minor = Number(whole + fraction.padEnd(digits, '0'));
  if (!Number.isSafeInteger(minor)) throw new Error('L’importo supera il limite consentito.');
  return minor;
}

export function decimal(minor, code) {
  if (minor == null) return '';
  const digits = currencyDigits(code);
  const value = String(minor).padStart(digits + 1, '0');
  return digits ? value.slice(0, -digits) + '.' + value.slice(-digits) : value;
}

export function formatMoney(minor, code) {
  const digits = currencyDigits(code);
  const formatter = new Intl.NumberFormat('it-IT', { style: 'currency', currency: code, useGrouping: 'always',
    minimumFractionDigits: digits, maximumFractionDigits: digits });
  const [whole, fraction] = decimal(minor, code).split('.');
  return formatter.formatToParts(BigInt(whole)).map(part => part.type === 'fraction' ? fraction : part.value).join('');
}

export function createCost(amount, paid, currency) {
  if (!String(amount).trim()) {
    if (String(paid).trim()) throw new Error('Inserisci il costo prima dell’importo pagato.');
    return null;
  }
  const cost = { currency, amount: parseMinor(amount, currency), paid: String(paid).trim() ? parseMinor(paid, currency) : null };
  if (cost.paid > cost.amount) throw new Error('L’importo pagato non può superare il costo.');
  return cost;
}

export function payment({ amount, paid }) {
  if (paid === amount) return { state: 'paid', label: amount ? 'Pagato' : 'Gratuito', due: 0 };
  if (!amount) return { state: 'unknown', label: 'Gratuito', due: 0 };
  if (paid === null) return { state: 'unknown', label: 'Pagamento non indicato', due: 0 };
  return { state: paid ? 'partial' : 'unpaid', label: paid ? 'Acconto' : 'Da pagare', due: amount - paid };
}

export function expenseTotals(items) {
  const totals = new Map();
  for (const { cost, categoryId } of items) {
    if (!cost) continue;
    const { amount, paid, currency } = cost;
    const entry = totals.get(currency) ?? { total: 0n, paid: 0n, due: 0n, unknown: 0n, categories: new Map() };
    entry.total += BigInt(amount);
    entry.paid += BigInt(paid ?? 0);
    entry.due += BigInt(payment(cost).due);
    entry.unknown += BigInt(paid === null ? amount : 0);
    entry.categories.set(categoryId, (entry.categories.get(categoryId) ?? 0n) + BigInt(amount));
    totals.set(currency, entry);
  }
  return totals;
}
