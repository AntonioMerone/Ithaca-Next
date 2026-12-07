export const config = Object.freeze({
  clientId: '894523876225-q1l6mv6078vg0p13ubpcaf6etn5eeq60.apps.googleusercontent.com',
  origin: 'https://antoniomerone.github.io',
  pickerKey: 'AIzaSyB9rk0uvFh73pDWV7Ph6lMdzVjjNd2w8RU', // Optional public browser key, restricted to Google Picker and the approved sites.
  scope: 'https://www.googleapis.com/auth/drive.file',
  rootName: 'ITHACA',
  rootId: '',
  expectedAccount: '',
  protocol: 1,
  interval: 30_000,
  chunk: 1024 * 1024,
  attempts: 4,
  retryBase: 750,
  maxOperationBytes: 16 * 1024 * 1024
});
