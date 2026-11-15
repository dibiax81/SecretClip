// SecretClip — local store on IndexedDB.
// It holds ONLY encrypted data: vault metadata (salt + encrypted master key)
// and records { id, iv, ct, updatedAt, deleted, dirty }.

const DB_NAME = 'secretclip';
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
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

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const getMeta = key => tx('meta', 'readonly', s => reqP(s.get(key)));
export const setMeta = (key, value) => tx('meta', 'readwrite', s => { s.put(value, key); });
export const delMeta = key => tx('meta', 'readwrite', s => { s.delete(key); });

export const getAllItems = () => tx('items', 'readonly', s => reqP(s.getAll()));
export const getItem = id => tx('items', 'readonly', s => reqP(s.get(id)));
export const putItem = rec => tx('items', 'readwrite', s => { s.put(rec); });
export const putItems = recs => tx('items', 'readwrite', s => { recs.forEach(r => s.put(r)); });

export async function wipeAll() {
  await tx('items', 'readwrite', s => { s.clear(); });
  await tx('meta', 'readwrite', s => { s.clear(); });
}
