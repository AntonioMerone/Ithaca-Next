import { config } from './config.js';
import { requireValue } from '../model.js';

export const pickerConfigured = Boolean(config.pickerKey);
let loading;

function load() {
  if (globalThis.google?.picker) return Promise.resolve(google.picker);
  loading ??= new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Google Picker non disponibile. Riprova con una connessione attiva.'));
    const ready = () => {
      clearTimeout(timer);
      if (globalThis.google?.picker) resolve(google.picker);
      else fail();
    };
    const bringPicker = () => globalThis.gapi?.load('picker', { callback: ready, onerror: fail, timeout: 15_000, ontimeout: fail });
    const timer = setTimeout(fail, 15_000);
    if (globalThis.gapi?.load) bringPicker();
    else {
      const script = document.createElement('script');
      script.async = true;
      script.src = 'https://apis.google.com/js/api.js';
      script.onload = bringPicker;
      script.onerror = fail;
      document.head.append(script);
    }
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}

export async function chooseDriveFolder(token, parent) {
  requireValue(pickerConfigured, 'Google Picker richiede la chiave browser del progetto Google.');
  const picker = await load();
  const view = new picker.DocsView(parent ? picker.ViewId.DOCS : picker.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true);
  if (parent) view.setParent(parent);
  return new Promise(resolve => {
    const builder = new picker.PickerBuilder().addView(view).setOAuthToken(token).setDeveloperKey(config.pickerKey)
      .setAppId(config.clientId.split('-')[0]).setOrigin(location.origin).setCallback(selection => {
        if (selection.action === picker.Action.PICKED) {
          if (parent) { resolve(Boolean(selection.docs?.length)); return; }
          const file = selection.docs?.[0];
          resolve(file ? { id: file.id, resourceKey: file.resourceKey } : null);
        } else if (selection.action === picker.Action.CANCEL) resolve(null);
      });
    if (parent) builder.enableFeature(picker.Feature.MULTISELECT_ENABLED);
    builder.build().setVisible(true);
  });
}
