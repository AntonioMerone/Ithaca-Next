export const config = Object.freeze({
  clientId: '894523876225-q1l6mv6078vg0p13ubpcaf6etn5eeq60.apps.googleusercontent.com',
  origin: 'https://antoniomerone.github.io',
  officialEndpoint: '', // Public HTTPS URL of the administrator's Worker.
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
