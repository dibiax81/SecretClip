// Service worker: makes the app usable offline (only the app files, never the data or the Google APIs),
// receives content shared from Android ("Share → SecretClip") and opens the note when a notification is clicked.
const CACHE = 'secretclip-v21';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'js/app.js', 'js/crypto.js', 'js/db.js', 'js/drive.js', 'js/sync.js', 'js/ocr.js', 'js/blocks.js', 'js/links.js',
  'js/search.js', 'js/clipboard.js', 'js/templates.js', 'js/notelinks.js', 'js/diff.js', 'js/embeds.js',
  'js/pdfview.js', 'js/bio.js', 'js/importers.js', 'js/i18n.js', 'js/i18n-en.js', 'js/icons.js', 'js/dial.js', 'js/onedrive.js', 'js/cloud.js', 'js/panes.js', 'js/features.js', 'js/vault-extras.js', 'js/merge.js', 'js/paste.js', 'js/auth-ms.js', 'auth-ms.html', 'extras.css', 'js/palette.js', 'js/tasks.js', 'js/recovery.js', 'js/views.js', 'js/media.js', 'js/filestore.js', 'js/targets.js', 'js/audio.js', 'js/whisper-worker.js', 'vendor/transformers/ort-wasm-simd-threaded.jsep.mjs', 'js/webclip.js', 'js/spaces.js', 'js/vaults.js', 'js/vaultsui.js'];
// vendor/ (OCR, pdf.js, KaTeX, Mermaid, highlight.js…) is cached on first use

self.addEventListener('install', e => {
  // a missing file must not prevent installation (nor receiving shared content)
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* ---------- sharing (Web Share Target) ----------
 * The content stays in IndexedDB only until the vault is unlocked: then it becomes an encrypted
 * note and the temporary copy is deleted. */
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('secretclip', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function storeShare(form) {
  const files = [];
  for (const f of form.getAll('files')) {
    if (f && typeof f === 'object' && f.size) files.push({ name: f.name || 'file', type: f.type || '', data: await f.arrayBuffer() });
  }
  const share = { title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '', files, at: Date.now() };
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const t = db.transaction('meta', 'readwrite');
    const s = t.objectStore('meta');
    const g = s.get('pendingShare');
    g.onsuccess = () => { s.put([...(g.result || []), share], 'pendingShare'); };
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      try { await storeShare(await e.request.formData()); } catch (ex) { console.warn('condivisione', ex); }
      return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network-first for the app files (immediate updates), cache when offline
  e.respondWith(
    fetch(e.request)
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

/* ---------- click on a reminder notification ---------- */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const noteId = e.notification.data?.noteId;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all[0];
    if (client) { await client.focus(); client.postMessage({ type: 'open-note', noteId }); }
    else await self.clients.openWindow('./');
  })());
});
