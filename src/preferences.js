import { validCurrency } from './money.js';

const prefix = 'ithaca-next:';
export const version = '2.0.1';
export const getPreference = (key, fallback = null) => {
  try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; }
  catch { return fallback; }
};
export const setPreference = (key, value) => localStorage.setItem(prefix + key, JSON.stringify(value));
export function defaultCurrency() {
  const code = getPreference('currency', 'EUR');
  return validCurrency(code) ? code : 'EUR';
}
export const lastBackup = () => getPreference('lastBackup');
export function backupReminder(now = Date.now()) {
  const last = getPreference('lastFullBackup');
  return !last || now - +new Date(last) > 30 * 86_400_000;
}
