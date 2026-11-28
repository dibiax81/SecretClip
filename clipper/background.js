// SecretClip Web Clipper — background: extracts the content from the tab and sends it to the SecretClip
// desktop app on this computer (http://127.0.0.1, with the pairing token). The app encrypts it as a note.
// Nothing is sent anywhere else.

const api = globalThis.browser || globalThis.chrome;
const PORTS = [47615, 47616, 47617];
const IT = (navigator.language || '').toLowerCase().startsWith('it');
const L = (it, en) => (IT ? it : en);

async function settings() {
  const s = await api.storage.local.get(['token', 'port', 'images']);
  return { token: s.token || '', port: s.port || 0, images: !!s.images };
}

/** Find the app: the saved port first, then the usual ones. */
async function findApp(token, port) {
  for (const p of port ? [port, ...PORTS.filter(x => x !== port)] : PORTS) {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/ping`, { headers: { 'X-SecretClip-Token': token }, cache: 'no-store' });
      if (r.status === 401) return { error: 'token' };
      if (r.ok && (await r.json()).app === 'SecretClip') { await api.storage.local.set({ port: p }); return { port: p }; }
    } catch { /* not on this port */ }
  }
  return { error: 'offline' };
}

/* ---------- content extraction (runs inside the page) ---------- */
function extract(mode) {
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return ''; } };
  const DROP = 'script,style,noscript,iframe,object,embed,form,button,input,select,textarea,nav,footer,aside,svg,canvas,video,audio,template,[aria-hidden="true"],[hidden]';
  function clean(root) {
    root.querySelectorAll(DROP).forEach(e => e.remove());
    root.querySelectorAll('a[href]').forEach(a => a.setAttribute('href', abs(a.getAttribute('href'))));
    root.querySelectorAll('img').forEach(i => {
      const src = i.currentSrc || i.getAttribute('src') || i.getAttribute('data-src') || '';
      if (!src || src.startsWith('data:image/svg')) { i.remove(); return; }
      i.setAttribute('src', abs(src));
      i.removeAttribute('srcset'); i.removeAttribute('sizes'); i.removeAttribute('loading');
    });
    return root;
  }
  const meta = n => document.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.content || '';
  const base = { title: document.title || '', url: location.href, site: meta('og:site_name') || location.hostname, description: meta('og:description') || meta('description') };
  if (mode === 'selection') {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return { ...base, kind: 'selection', html: '', empty: true };
    const box = document.createElement('div');
    for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
    return { ...base, kind: 'selection', html: clean(box).innerHTML };
  }
  if (mode === 'bookmark') return { ...base, kind: 'bookmark', html: '', image: abs(meta('og:image')) };
  let root;
  if (mode === 'article') {
    root = document.querySelector('article, [itemprop="articleBody"], main, [role="main"]');
    if (!root) {
      // the element with the most paragraph text
      let best = null, score = 0;
      for (const el of document.querySelectorAll('div, section')) {
        const s = [...el.querySelectorAll(':scope > p, :scope > div > p')].reduce((a, p) => a + p.textContent.trim().length, 0);
        if (s > score) { score = s; best = el; }
      }
      root = best || document.body;
    }
  } else root = document.body;
  return { ...base, kind: mode, html: clean(root.cloneNode(true)).innerHTML };
}

/** Images → data: URLs (the app can't load images from the internet). Needs the optional host permission.
 * (No DOMParser in a service worker: the img tags are rewritten with a regular expression.) */
async function inlineImages(html, maxImages = 25, maxBytes = 12e6) {
  if (!(await api.permissions.contains({ origins: ['<all_urls>'] }))) return html;
  const unesc = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const urls = [...new Set([...html.matchAll(/<img\b[^>]*?\ssrc="(https?:[^"]+)"/gi)].map(m => m[1]))].slice(0, maxImages);
  const map = new Map();
  let total = 0;
  for (const u of urls) {
    if (total > maxBytes) break;
    try {
      const r = await fetch(unesc(u), { credentials: 'omit' });
      const b = await r.blob();
      if (!/^image\/(png|jpe?g|gif|webp)$/.test(b.type) || b.size > 4e6) continue;
      const buf = new Uint8Array(await b.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      map.set(u, `data:${b.type};base64,${btoa(bin)}`);
      total += b.size;
    } catch { /* image not reachable: dropped */ }
  }
  // images not inlined are removed (they would be blocked in the app anyway)
  return html.replace(/<img\b[^>]*?\ssrc="([^"]*)"[^>]*>/gi, (tag, src) => (map.has(src) ? tag.replace(`src="${src}"`, `src="${map.get(src)}"`) : (src.startsWith('data:image/') ? tag : '')));
}

async function clip(mode, tab, extra = {}) {
  const { token, port, images } = await settings();
  if (!token) return { ok: false, error: L('Inserisci il codice di abbinamento (apri il popup)', 'Enter the pairing code (open the popup)') };
  const app = await findApp(token, port);
  if (app.error === 'token') return { ok: false, error: L('Codice di abbinamento errato: copialo da SecretClip → Impostazioni → Web clipper', 'Wrong pairing code: copy it from SecretClip → Settings → Web clipper') };
  if (app.error) return { ok: false, error: L('SecretClip desktop non è aperto (o il web clipper è disattivato nelle impostazioni)', 'SecretClip desktop is not running (or the web clipper is turned off in its settings)') };
  let data;
  if (mode === 'screenshot') {
    const shot = await api.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    data = { kind: 'screenshot', title: tab.title || '', url: tab.url || '', html: `<p><img src="${shot}" alt=""></p>` };
  } else if (mode === 'image' && extra.srcUrl) {
    data = { kind: 'image', title: tab.title || '', url: tab.url || '', html: `<p><img src="${extra.srcUrl}" alt=""></p>` };
  } else {
    const [res] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: extract, args: [mode] });
    data = res?.result;
    if (!data) return { ok: false, error: L('Questa pagina non si può leggere (pagina del browser o protetta)', 'This page cannot be read (browser or protected page)') };
    if (data.empty) return { ok: false, error: L('Seleziona prima del testo nella pagina', 'Select some text on the page first') };
  }
  if (images && data.html) data.html = await inlineImages(data.html);
  if (extra.note) data.note = extra.note;
  if (extra.tags) data.tags = extra.tags;
  const body = JSON.stringify({ v: 1, ...data, at: Date.now() });
  const r = await fetch(`http://127.0.0.1:${app.port}/clip`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SecretClip-Token': token }, body });
  if (r.status === 429) return { ok: false, error: L('SecretClip è bloccato e ha troppi ritagli in attesa: sbloccalo', 'SecretClip is locked with too many clips waiting: unlock it') };
  return r.ok ? { ok: true } : { ok: false, error: `HTTP ${r.status}` };
}

api.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'clip') {
    api.tabs.query({ active: true, currentWindow: true }).then(([tab]) => clip(msg.mode, tab, msg)).then(reply, e => reply({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === 'ping') {
    settings().then(s => (s.token ? findApp(s.token, s.port) : { error: 'token' })).then(reply);
    return true;
  }
  return false;
});

/* ---------- right-click menu ---------- */
function menus() {
  api.contextMenus.removeAll(() => {
    api.contextMenus.create({ id: 'sc-selection', title: L('Salva la selezione in SecretClip', 'Save selection to SecretClip'), contexts: ['selection'] });
    api.contextMenus.create({ id: 'sc-article', title: L('Salva l\'articolo in SecretClip', 'Save article to SecretClip'), contexts: ['page'] });
    api.contextMenus.create({ id: 'sc-image', title: L('Salva l\'immagine in SecretClip', 'Save image to SecretClip'), contexts: ['image'] });
    api.contextMenus.create({ id: 'sc-link', title: L('Salva il link in SecretClip', 'Save link to SecretClip'), contexts: ['link'] });
  });
}
api.runtime.onInstalled.addListener(menus);
api.runtime.onStartup?.addListener(menus);
api.contextMenus.onClicked.addListener(async (info, tab) => {
  let res;
  if (info.menuItemId === 'sc-selection') res = await clip('selection', tab);
  else if (info.menuItemId === 'sc-article') res = await clip('article', tab);
  else if (info.menuItemId === 'sc-image') res = await clip('image', tab, { srcUrl: info.srcUrl });
  else if (info.menuItemId === 'sc-link') res = await clip('bookmark', { ...tab, url: info.linkUrl, title: info.linkUrl }, {});
  api.action.setBadgeText({ text: res?.ok ? '✓' : '!', tabId: tab.id });
  api.action.setBadgeBackgroundColor?.({ color: res?.ok ? '#16A34A' : '#E11D48' });
  setTimeout(() => api.action.setBadgeText({ text: '', tabId: tab.id }), 2500);
});
