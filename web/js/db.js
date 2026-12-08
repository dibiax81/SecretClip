// SecretClip — local store on IndexedDB.
// It holds ONLY encrypted data: vault metadata (salt + encrypted master key)
// and records { id, iv, ct, updatedAt, deleted, dirty }.
// The vault in use lives in its own database (vaults.js: "secretclip" for the first vault,
// "secretclip-v-<id>" for the others); every shared notebook (spaces.js) has its own database
// "secretclip-space-<id>" with the same shape, so the same sync code works on all of them.

import { current as currentVault } from './vaults.js';

const DB_VERSION = 1;

/** A store bound to one IndexedDB database. */
export function makeDb(name) {
  let dbPromise;
  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(name, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
          if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  return {
    name,
    getMeta: key => tx('meta', 'readonly', s => reqP(s.get(key))),
    setMeta: (key, value) => tx('meta', 'readwrite', s => { s.put(value, key); }),
    delMeta: key => tx('meta', 'readwrite', s => { s.delete(key); }),
    getAllItems: () => tx('items', 'readonly', s => reqP(s.getAll())),
    getItem: id => tx('items', 'readonly', s => reqP(s.get(id))),
    putItem: rec => tx('items', 'readwrite', s => { s.put(rec); }),
    putItems: recs => tx('items', 'readwrite', s => { recs.forEach(r => s.put(r)); }),
    async wipeAll() {
      await tx('items', 'readwrite', s => { s.clear(); });
      await tx('meta', 'readwrite', s => { s.clear(); });
    },
    /** Close and delete the whole database (leaving a shared notebook). */
    async drop() {
      if (dbPromise) { (await dbPromise).close(); dbPromise = null; }
      await new Promise((res, rej) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = res; r.onerror = () => rej(r.error); r.onblocked = res; });
    },
  };
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const main = makeDb(currentVault().db); // fixed for the page: switching vault reloads it
export const getMeta = main.getMeta;
export const setMeta = main.setMeta;
export const delMeta = main.delMeta;
export const getAllItems = main.getAllItems;
export const getItem = main.getItem;
export const putItem = main.putItem;
export const putItems = main.putItems;
export const wipeAll = main.wipeAll;
export { main as mainDb };
