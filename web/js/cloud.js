// SecretClip — the cloud service the vault is synced with: Google Drive or Microsoft OneDrive.
// One service at a time. sync.js talks only to this module, which forwards to drive.js or onedrive.js.

import * as gdrive from './drive.js';
import * as onedrive from './onedrive.js';

const KEY = 'sc.provider';
export const PROVIDERS = { google: 'Google Drive', onedrive: 'OneDrive' };

export function provider() {
  try { const p = localStorage.getItem(KEY); return p === 'onedrive' ? 'onedrive' : 'google'; } catch { return 'google'; }
}
export function setProvider(p) {
  try { localStorage.setItem(KEY, p === 'onedrive' ? 'onedrive' : 'google'); } catch { /* storage not available */ }
}
export const label = (p = provider()) => PROVIDERS[p];
const impl = () => (provider() === 'onedrive' ? onedrive : gdrive);

export const isConnected = () => impl().isConnected();
export const disconnect = () => impl().disconnect();
export const listFiles = (...a) => impl().listFiles(...a);
export const download = (...a) => impl().download(...a);
export const upload = (...a) => impl().upload(...a);
