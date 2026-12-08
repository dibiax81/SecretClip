// SecretClip — the cloud service the vault is synced with: Google Drive, Microsoft OneDrive, or one of the
// "file" targets of filestore.js (WebDAV / Nextcloud, local folder, S3-compatible).
// One service at a time. sync.js talks only to this module, which forwards to the chosen implementation.

import * as gdrive from './drive.js';
import * as onedrive from './onedrive.js';
import { makeStore, KINDS, setVaultFolder } from './filestore.js';
import { t as T } from './i18n.js';
import { vk, current as currentVault } from './vaults.js';

const KEY = () => vk('sc.provider'); // per vault (vaults.js)
export const PROVIDERS = { google: 'Google Drive', onedrive: 'OneDrive', webdav: KINDS.webdav.label, folder: KINDS.folder.label, s3: KINDS.s3.label };
const stores = { webdav: makeStore('webdav'), folder: makeStore('folder'), s3: makeStore('s3') };
export const isStore = p => p in stores;

export function provider() {
  try { const p = localStorage.getItem(KEY()); return PROVIDERS[p] ? p : 'google'; } catch { return 'google'; }
}
export function setProvider(p) {
  try { localStorage.setItem(KEY(), PROVIDERS[p] ? p : 'google'); } catch { /* storage not available */ }
}
export const label = (p = provider()) => (isStore(p) ? T(PROVIDERS[p]) : PROVIDERS[p]);
const impl = () => { const p = provider(); return p === 'onedrive' ? onedrive : isStore(p) ? stores[p] : gdrive; };

/* The vault in use syncs into its own subfolder (vaults.js); the first vault keeps the root, as before 0.5.
 * Google's hidden app folder has no visible structure, so there the subfolder is a name prefix "<folder>/". */
const FOLDER = currentVault().folder || '';
export const folder = () => FOLDER;
onedrive.setFolder(FOLDER);
setVaultFolder(FOLDER);
const PFX = FOLDER ? FOLDER + '/' : '';
const isGoogle = () => !isStore(provider()) && provider() !== 'onedrive';
/** Connect a file target (WebDAV, folder, S3); the OAuth services connect through app.js. */
export const connectStore = interactive => stores[provider()].connect(interactive);

export const isConnected = () => impl().isConnected();
export const disconnect = () => impl().disconnect();
export async function listFiles(...a) {
  const files = await impl().listFiles(...a);
  if (!isGoogle()) return files;
  // only this vault's files: "<folder>/name" for the other vaults, names without "/" for the first one
  return PFX ? files.filter(f => f.name.startsWith(PFX)).map(f => ({ ...f, name: f.name.slice(PFX.length) }))
    : files.filter(f => !f.name.includes('/'));
}
export const download = (...a) => impl().download(...a);
export const upload = (name, ...a) => impl().upload(isGoogle() ? PFX + name : name, ...a);
