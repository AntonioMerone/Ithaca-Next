import { validDriveId } from './drive-client.js';
import { requireValue } from '../model.js';

export const driveFolderURL = (id, resourceKey) => 'https://drive.google.com/drive/folders/' + encodeURIComponent(id) +
  (resourceKey ? '?resourcekey=' + encodeURIComponent(resourceKey) : '');

export function invitationURL(base, { folder, resourceKey }) {
  const url = new URL('./', base);
  url.hash = new URLSearchParams({ share: folder, ...(resourceKey && { key: resourceKey }) }).toString();
  return url.href;
}

export function invitationResource(params) {
  const id = params.get('folder');
  const resourceKey = params.get('key');
  requireValue(validDriveId(id) && (!resourceKey || validDriveId(resourceKey)), 'Il link Drive del viaggio non è valido.');
  return { id, ...(resourceKey && { resourceKey }) };
}

export const directAnyonePermission = permissions => permissions.find(permission => permission.type === 'anyone' &&
  !permission.permissionDetails?.some(detail => detail.inherited));

export async function manageTripLink(drive, folder, method = 'GET') {
  const file = await drive.get(folder);
  requireValue(file.ownedByMe && file.capabilities?.canShare, 'Solo il proprietario Drive può gestire il link del viaggio.');
  let link = directAnyonePermission(await drive.permissions(folder));
  if (method === 'POST' && (link?.role !== 'writer' || link.allowFileDiscovery)) {
    link = await drive.enableLink(folder, link);
  }
  if (method === 'DELETE' && link?.role === 'writer') {
    await drive.revokeLink(folder, link.id);
    return null;
  }
  if (link?.role !== 'writer') return null;
  const current = method === 'POST' ? await drive.get(folder) : file;
  return { folder, resourceKey: current.resourceKey };
}
