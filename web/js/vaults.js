// SecretClip — several vaults on the same device.
//
// Every vault is independent: its own password, recovery kit, notes, IndexedDB database and sync target.
//   • The first vault ("main") keeps the historical database name "secretclip" and the cloud root, so
//     installations from before 0.5 keep working unchanged.
//   • Every other vault gets the database "secretclip-v-<id>" and, in the cloud, its own subfolder
//     (Google Drive: a name prefix in the hidden app folder; OneDrive, WebDAV, local folder, S3: a real folder).
//   • A vault can also be linked to a vault file (.secretclip) that is saved after every change: it can be
//     copied, kept on a USB stick or in any synced folder, and opened on another device.
//
// The list of vaults (names only, never contents) lives in localStorage "sc.vaults"; the one in use is
// "sc.vault". Switching vault reloads the page, so no decrypted state can leak from one vault to another.
// Device-local preferences that refer to a vault's content (recent notes, collapsed notebooks, reminders,
// sync service…) are kept per vault through vk().

const LIST_KEY = 'sc.vaults';
const CUR_KEY = 'sc.vault';
export const MAIN = 'main';
export const FILE_EXT = '.secretclip';

const read = () => { try { return JSON.parse(localStorage.getItem(LIST_KEY) || '[]'); } catch { return []; } };
const write = list => { try { localStorage.setItem(LIST_KEY, JSON.stringify(list)); } catch { /* storage not available */ } };

/** All the vaults of this device; the main one is always first. */
export function list() {
  const l = read();
  if (!l.some(v => v.id === MAIN)) l.unshift({ id: MAIN, name: '', db: 'secretclip', folder: '', createdAt: 0 });
  return l.sort((a, b) => (a.id === MAIN ? -1 : b.id === MAIN ? 1 : a.createdAt - b.createdAt));
}
export const get = id => list().find(v => v.id === id) || null;
export function current() {
  let id = MAIN;
  try { id = localStorage.getItem(CUR_KEY) || MAIN; } catch { /* default */ }
  return get(id) || get(MAIN);
}
export const isMain = () => current().id === MAIN;

/** Name shown to the user ("" for an unnamed main vault: the UI shows a default label). */
export const displayName = (v, mainLabel) => v.name || (v.id === MAIN ? mainLabel : v.id);

/** localStorage key for a device preference of the vault in use (unchanged for the main vault). */
export const vk = key => (isMain() ? key : `${key}@${current().id}`);

/** Cloud subfolder from a vault name: letters, digits, space, dot, dash, underscore; never empty. */
export function folderName(name) {
  const f = String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ._-]+/g, '').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(0, 48);
  return f || 'SecretClip-' + Math.random().toString(36).slice(2, 8);
}

function update(id, patch) {
  const l = list();
  const i = l.findIndex(v => v.id === id);
  if (i < 0) throw new Error('vault not found');
  l[i] = { ...l[i], ...patch };
  write(l);
  return l[i];
}

/** Register a new vault (empty: the setup screen creates or restores it after switching). */
export function create(name, { folder = null, file = null } = {}) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) throw new Error('name');
  const l = list();
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const used = new Set(l.map(v => (v.folder || '').toLowerCase()));
  let f = folder ? folderName(folder) : folderName(clean);
  for (let k = 2; used.has(f.toLowerCase()); k++) f = `${folderName(folder || clean)} ${k}`;
  const v = { id, name: clean, db: 'secretclip-v-' + id, folder: f, createdAt: Date.now(), ...(file ? { file } : {}) };
  l.push(v);
  write(l);
  return v;
}
export const rename = (id, name) => update(id, { name: String(name || '').trim().slice(0, 60) });
export const setFolder = (id, folder) => update(id, { folder: id === MAIN ? '' : folderName(folder) });
export const setFile = (id, file) => update(id, { file: file || undefined });

/** Make `id` the vault in use. The caller reloads the page. */
export function select(id) {
  if (!get(id)) throw new Error('vault not found');
  try { localStorage.setItem(CUR_KEY, id); } catch { /* storage not available */ }
}

/** Forget a vault on this device: deletes its local database and preferences, not the cloud copy or the file. */
export async function removeLocal(id) {
  const v = get(id);
  if (!v) return;
  await new Promise(res => { const r = indexedDB.deleteDatabase(v.db); r.onsuccess = r.onerror = r.onblocked = () => res(); });
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.endsWith('@' + id)) localStorage.removeItem(k);
    }
  } catch { /* storage not available */ }
  if (id === MAIN) { update(MAIN, { name: '', file: undefined }); return; }
  write(read().filter(x => x.id !== id));
  if (current().id === id) select(MAIN);
}

/** Does this vault already have a local database with a vault in it? (to show "locked" vs "empty") */
export function hasData(v) {
  return new Promise(res => {
    const r = indexedDB.open(v.db);
    r.onupgradeneeded = () => { r.transaction.abort(); res(false); };
    r.onerror = () => res(false);
    r.onsuccess = () => {
      const db = r.result;
      try {
        if (!db.objectStoreNames.contains('meta')) { db.close(); return res(false); }
        const g = db.transaction('meta', 'readonly').objectStore('meta').get('vault');
        g.onsuccess = () => { db.close(); res(!!g.result); };
        g.onerror = () => { db.close(); res(false); };
      } catch { db.close(); res(false); }
    };
  });
}
