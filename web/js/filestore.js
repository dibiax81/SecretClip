// SecretClip — sync targets beyond Google Drive and OneDrive (Joplin-style):
//   • WebDAV (Nextcloud, ownCloud, a NAS, Box, Koofr…)
//   • Local folder (synced by Syncthing, Dropbox, iCloud Drive, a network share…)
//   • S3-compatible storage (AWS S3, Backblaze B2, Cloudflare R2, MinIO, Wasabi…)
// They store exactly the same encrypted files as the other services: the server never sees a key.
//
// Every target is a plain "folder of files" with four operations (list, read, write, remove). The sync
// metadata (updatedAt, vaultId) is kept in the file name, like OneDrive does, so listing is enough to
// know what changed. Updates write the new name first and remove the old one afterwards: two copies of a
// record can exist for a moment and the newest one wins.
//
// The desktop app talks to WebDAV and S3 through its own HTTP client (no CORS, no browser policy limits)
// and to the local folder through the file system. In the browser only the local folder is available
// (File System Access API, Chrome/Edge): the page's security policy doesn't allow arbitrary servers.

import { encodeName, decodeName } from './onedrive.js';
import { t as T } from './i18n.js';

const tauri = globalThis.__TAURI__;
export const isDesktop = !!tauri?.core?.invoke;
const invoke = (c, a) => tauri.core.invoke(c, a);
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export const KINDS = {
  webdav: { label: 'WebDAV / Nextcloud', desktopOnly: true },
  folder: { label: 'Cartella locale', desktopOnly: false },
  s3: { label: 'S3 compatibile', desktopOnly: true },
};
export const available = kind => !!KINDS[kind] && (!KINDS[kind].desktopOnly || isDesktop) && (kind !== 'folder' || isDesktop || 'showDirectoryPicker' in window);

/* ---------- configuration (this device only) ---------- */
const CFG = kind => 'sc.store.' + kind;
export function getConfig(kind) { try { return JSON.parse(localStorage.getItem(CFG(kind)) || 'null') || {}; } catch { return {}; } }
export function setConfig(kind, cfg) { localStorage.setItem(CFG(kind), JSON.stringify(cfg)); }
export function configured(kind, cfg = null) {
  const c = cfg || getConfig(kind);
  if (kind === 'webdav') return !!c.url;
  if (kind === 'folder') return isDesktop ? !!c.path : !!c.picked;
  if (kind === 's3') return !!(c.endpoint && c.bucket && c.key && c.secret);
  return false;
}

/* ---------- HTTP (desktop: native client) ---------- */
async function http(method, url, { headers = {}, body = null } = {}) {
  if (!isDesktop) throw new Error(T('Disponibile solo nell\'app desktop'));
  const r = await invoke('http_request', { method, url, headers: Object.entries(headers), body: body == null ? null : b64(typeof body === 'string' ? enc.encode(body) : body) });
  const bytes = unb64(r.body);
  return { status: r.status, text: () => dec.decode(bytes), bytes, headers: new Map(r.headers.map(([k, v]) => [k.toLowerCase(), v])) };
}
const ok = (r, what) => { if (r.status < 200 || r.status >= 300) throw new Error(`${what} ${r.status}: ${r.text().slice(0, 200)}`); return r; };

/* ---------- WebDAV ---------- */
function webdav(cfg) {
  const base = cfg.url.replace(/\/*$/, '/');
  const auth = cfg.user ? { Authorization: 'Basic ' + btoa(unescape(encodeURIComponent(`${cfg.user}:${cfg.pass || ''}`))) } : {};
  const url = name => base + encodeURIComponent(name);
  return {
    async test() {
      if (cfg.parent) await webdav({ ...cfg, url: cfg.parent, parent: null }).test(); // the vault subfolder lives inside it
      const r = await http('PROPFIND', base, { headers: { ...auth, Depth: '0' } });
      if (r.status === 404) ok(await http('MKCOL', base, { headers: auth }), 'WebDAV MKCOL');
      else if (r.status === 401 || r.status === 403) throw new Error(T('WebDAV: utente o password errati ({0})', r.status));
      else ok(r, 'WebDAV');
    },
    async list() {
      const r = ok(await http('PROPFIND', base, { headers: { ...auth, Depth: '1', 'Content-Type': 'application/xml' },
        body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>' }), 'WebDAV PROPFIND');
      const doc = new DOMParser().parseFromString(r.text(), 'application/xml');
      const out = [];
      for (const resp of doc.getElementsByTagNameNS('DAV:', 'response')) {
        const href = resp.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent || '';
        if (resp.getElementsByTagNameNS('DAV:', 'collection').length) continue;
        const name = decodeURIComponent(href.replace(/\/$/, '').split('/').pop() || '');
        if (name) out.push(name);
      }
      return out;
    },
    async read(name) { return ok(await http('GET', url(name), { headers: auth }), 'WebDAV GET').text(); },
    async write(name, text) { ok(await http('PUT', url(name), { headers: { ...auth, 'Content-Type': 'application/json' }, body: text }), 'WebDAV PUT'); },
    async remove(name) { const r = await http('DELETE', url(name), { headers: auth }); if (r.status !== 404) ok(r, 'WebDAV DELETE'); },
  };
}

/* ---------- local folder ---------- */
let dirHandle = null; // browser: FileSystemDirectoryHandle (kept in IndexedDB between sessions)
const HANDLE_DB = 'secretclip-fs';
function handleStore(mode, fn) {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(HANDLE_DB, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('h');
    rq.onsuccess = () => {
      const tx = rq.result.transaction('h', mode);
      const r = fn(tx.objectStore('h'));
      tx.oncomplete = () => res(r?.result);
      tx.onerror = () => rej(tx.error);
    };
    rq.onerror = () => rej(rq.error);
  });
}
export async function pickFolder() {
  if (isDesktop) {
    const p = await invoke('plugin:dialog|open', { options: { directory: true, multiple: false, title: T('Cartella per l\'archivio cifrato') } });
    return typeof p === 'string' ? p : null;
  }
  const h = await window.showDirectoryPicker({ id: 'secretclip', mode: 'readwrite' });
  dirHandle = h;
  await handleStore('readwrite', s => s.put(h, 'dir'));
  return h.name;
}
async function browserDir(interactive) {
  dirHandle ||= await handleStore('readonly', s => s.get('dir'));
  if (!dirHandle) throw new Error(T('Scegli prima la cartella'));
  let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted' && interactive) perm = await dirHandle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') throw new Error('DRIVE_AUTH');
  return dirHandle;
}
/** The chosen folder, or the vault's subfolder inside it (created on first use). */
async function browserDirFor(cfg, interactive) {
  const d = await browserDir(interactive);
  return cfg.sub ? d.getDirectoryHandle(cfg.sub, { create: true }) : d;
}
const SAFE_NAME = /^[A-Za-z0-9._@=-]{1,200}\.json$/;
function folder(cfg) {
  if (isDesktop) {
    const dir = cfg.path;
    return {
      async test() { await invoke('folder_op', { op: 'ensure', dir }); },
      list: () => invoke('folder_op', { op: 'list', dir }),
      read: name => invoke('folder_op', { op: 'read', dir, name }),
      write: (name, text) => invoke('folder_op', { op: 'write', dir, name, text }),
      remove: name => invoke('folder_op', { op: 'remove', dir, name }),
    };
  }
  return {
    async test(interactive) { await browserDirFor(cfg, interactive); },
    async list() {
      const d = await browserDirFor(cfg, false), out = [];
      for await (const [name, h] of d.entries()) if (h.kind === 'file' && SAFE_NAME.test(name)) out.push(name);
      return out;
    },
    async read(name) { const d = await browserDirFor(cfg, false); return (await (await d.getFileHandle(name)).getFile()).text(); },
    async write(name, text) {
      const d = await browserDirFor(cfg, false);
      const w = await (await d.getFileHandle(name, { create: true })).createWritable();
      await w.write(text); await w.close(); // the browser writes to a temporary file and swaps it in on close
    },
    async remove(name) { const d = await browserDirFor(cfg, false); try { await d.removeEntry(name); } catch (ex) { if (ex.name !== 'NotFoundError') throw ex; } },
  };
}

/* ---------- S3 (Signature V4, signed here, sent by the desktop HTTP client) ---------- */
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async data => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}
const rfc3986 = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
/** Sign an S3 request (path-style). Returns { url, headers }. Exported for the tests. */
export async function signS3({ method, endpoint, region, bucket, key = '', query = {}, body = '', accessKey, secretKey, now = new Date(), pathStyle = true }) {
  const ep = new URL(endpoint);
  // path style: https://endpoint/bucket/key (MinIO, most providers) · virtual host: https://bucket.endpoint/key
  const segs = [...(pathStyle ? [bucket] : []), ...key.split('/').filter(Boolean)];
  const path = '/' + segs.map(rfc3986).join('/') + (key.endsWith('/') && key ? '/' : '');
  const qs = Object.keys(query).sort().map(k => `${rfc3986(k)}=${rfc3986(query[k])}`).join('&');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const payloadHash = await sha256(body);
  const host = pathStyle ? ep.host : `${bucket}.${ep.host}`;
  const headers = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const signed = Object.keys(headers).sort();
  const canonical = [method, path, qs, signed.map(h => `${h}:${headers[h]}\n`).join(''), signed.join(';'), payloadHash].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256(canonical)].join('\n');
  let k = await hmac('AWS4' + secretKey, day);
  k = await hmac(k, region); k = await hmac(k, 's3'); k = await hmac(k, 'aws4_request');
  const sig = hex(await hmac(k, toSign));
  const { host: _h, ...send } = headers;
  send.Authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}`;
  return { url: `${ep.protocol}//${host}${path}${qs ? '?' + qs : ''}`, headers: send, canonical };
}
function s3(cfg) {
  const prefix = (cfg.prefix || 'SecretClip').replace(/^\/+|\/+$/g, '');
  const keyOf = name => (prefix ? prefix + '/' : '') + name;
  const req = async (method, key, { query = {}, body = '' } = {}) => {
    const s = await signS3({ method, endpoint: cfg.endpoint, region: cfg.region || 'us-east-1', bucket: cfg.bucket, key, query, body, accessKey: cfg.key, secretKey: cfg.secret, pathStyle: cfg.style !== 'virtual' });
    return http(method, s.url, { headers: method === 'PUT' ? { ...s.headers, 'Content-Type': 'application/json' } : s.headers, body: method === 'PUT' ? body : null });
  };
  const api = {
    async test() {
      const r = await req('GET', '', { query: { 'list-type': '2', 'max-keys': '1', prefix: prefix ? prefix + '/' : '' } });
      if (r.status === 403) throw new Error(T('S3: chiavi non valide o senza permessi sul bucket (403)'));
      ok(r, 'S3');
    },
    async list() {
      const out = [];
      let token = '';
      do {
        const q = { 'list-type': '2', prefix: prefix ? prefix + '/' : '' };
        if (token) q['continuation-token'] = token;
        const r = ok(await req('GET', '', { query: q }), 'S3 list');
        const doc = new DOMParser().parseFromString(r.text(), 'application/xml');
        for (const c of doc.getElementsByTagName('Contents')) {
          const k = c.getElementsByTagName('Key')[0]?.textContent || '';
          const name = k.slice(prefix ? prefix.length + 1 : 0);
          if (SAFE_NAME.test(name)) out.push(name);
        }
        token = doc.getElementsByTagName('IsTruncated')[0]?.textContent === 'true' ? doc.getElementsByTagName('NextContinuationToken')[0]?.textContent || '' : '';
      } while (token);
      return out;
    },
    async read(name) { return ok(await req('GET', keyOf(name)), 'S3 GET').text(); },
    async write(name, text) { ok(await req('PUT', keyOf(name), { body: text }), 'S3 PUT'); },
    async remove(name) { const r = await req('DELETE', keyOf(name)); if (r.status !== 404) ok(r, 'S3 DELETE'); },
  };
  return api;
}

/* ---------- subfolder of the vault in use (vaults.js) ---------- */
let vaultFolder = '';
export function setVaultFolder(f) { vaultFolder = f || ''; }
function inFolder(kind, cfg, sub) {
  if (!sub) return cfg;
  if (kind === 'webdav') return { ...cfg, parent: cfg.url, url: cfg.url.replace(/\/*$/, '/') + encodeURIComponent(sub) + '/' };
  if (kind === 's3') return { ...cfg, prefix: [(cfg.prefix || 'SecretClip').replace(/^\/+|\/+$/g, ''), sub].filter(Boolean).join('/') };
  if (kind === 'folder') {
    if (!isDesktop) return { ...cfg, sub };
    const sep = cfg.path?.includes('\\') && !cfg.path.includes('/') ? '\\' : '/';
    return { ...cfg, path: cfg.path.replace(/[\\/]+$/, '') + sep + sub };
  }
  return cfg;
}

/* ---------- the cloud.js interface on top of a backend ---------- */
const BACKENDS = { webdav, folder, s3 };
/** Store object with the same interface as drive.js / onedrive.js. */
export function makeStore(kind, cfgOverride = null) {
  let connected = false;
  const be = () => BACKENDS[kind](cfgOverride || inFolder(kind, getConfig(kind), vaultFolder));
  return {
    kind,
    label: () => T(KINDS[kind].label),
    isConnected: () => connected,
    disconnect() { connected = false; },
    async connect(interactive = true) {
      if (!available(kind)) throw new Error(T('{0} è disponibile solo nell\'app desktop', T(KINDS[kind].label)));
      if (!configured(kind, cfgOverride)) throw new Error(T('Configura prima {0} nelle impostazioni', T(KINDS[kind].label)));
      await be().test(interactive);
      connected = true;
    },
    async listFiles() {
      const best = new Map(), stale = [];
      for (const fileName of await be().list()) {
        const d = decodeName(fileName);
        if (!d) continue;
        const f = { id: fileName, ...d };
        const prev = best.get(f.name);
        if (!prev) { best.set(f.name, f); continue; }
        const newer = Number(f.appProperties.updatedAt || 0) > Number(prev.appProperties.updatedAt || 0);
        stale.push(newer ? prev.id : f.id);
        if (newer) best.set(f.name, f);
      }
      // copies left by an interrupted update: removed quietly
      for (const id of stale.slice(0, 50)) be().remove(id).catch(() => {});
      return [...best.values()];
    },
    async download(fileId) { return JSON.parse(await be().read(fileId)); },
    async upload(name, obj, appProperties = {}, fileId = null) {
      const fileName = encodeName(name, appProperties);
      const b = be();
      await b.write(fileName, JSON.stringify(obj));
      if (fileId && fileId !== fileName) await b.remove(fileId);
      return fileName;
    },
    /** Extra files outside the record scheme (shared notebooks: members). */
    raw: () => be(),
  };
}
