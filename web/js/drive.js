// SecretClip — sync with Google Drive (hidden appDataFolder).
// Minimal scope: drive.appdata => the app sees ONLY its own files, not the rest of the Drive.
// Only encrypted blobs go to Drive: vault.json (salt + encrypted master key) and item-<id>.json.


import { t as T } from './i18n.js';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

let tokenClient = null;
let accessToken = null;
let tokenExpiry = 0;
let gisLoading = null;

// Desktop app (Tauri): Google sign-in is done by the native code (PKCE + system browser)
// and the refresh token stays in the operating system keychain.
const tauri = window.__TAURI__;
export const isDesktop = !!tauri?.core?.invoke;
let desktopCreds = null; // { clientId, clientSecret } for silent renewals

/** Google client embedded in the desktop build (null = enter Client ID/secret in the settings). */
export let builtinClient = null;
export async function loadBuiltinClient() {
  if (!isDesktop) return null;
  try { builtinClient = (await tauri.core.invoke('google_builtin_client')) || null; } catch { builtinClient = null; }
  return builtinClient;
}

function setToken(resp) {
  accessToken = resp.access_token;
  tokenExpiry = Date.now() + Number(resp.expires_in || 3600) * 1000;
}

async function desktopConnect(clientId, clientSecret, interactive) {
  if (!clientId) throw new Error(T('Inserisci prima il Google Client ID nelle impostazioni'));
  desktopCreds = { clientId, clientSecret: clientSecret || '' };
  const invoke = tauri.core.invoke;
  try {
    setToken(await invoke('google_refresh', desktopCreds)); // no window if consent was already given
  } catch (err) {
    if (!interactive) throw new Error(String(err));
    setToken(await invoke('google_login', desktopCreds).catch(e => { throw new Error(String(e)); }));
  }
}

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error(T('Impossibile caricare Google Identity Services (sei offline?)')));
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

export function isConnected() {
  return !!accessToken && Date.now() < tokenExpiry - 60_000;
}

export function disconnect() {
  if (isDesktop) {
    if (desktopCreds) tauri.core.invoke('google_logout', { clientId: desktopCreds.clientId }).catch(() => {});
    desktopCreds = null;
  } else if (accessToken && window.google?.accounts?.oauth2) {
    google.accounts.oauth2.revoke(accessToken, () => {});
  }
  accessToken = null;
  tokenExpiry = 0;
}

/** Get an OAuth token. interactive=false tries without showing the consent screen. */
export async function connect(clientId, interactive = true, clientSecret = '') {
  if (isDesktop) return desktopConnect(clientId, clientSecret, interactive);
  if (!clientId) throw new Error(T('Inserisci prima il Google Client ID nelle impostazioni'));
  await loadGis();
  return new Promise((resolve, reject) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: resp => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        accessToken = resp.access_token;
        tokenExpiry = Date.now() + Number(resp.expires_in || 3600) * 1000;
        resolve();
      },
      error_callback: err => reject(new Error(err?.message || err?.type || T('Accesso Google annullato'))),
    });
    // '' = show consent only the first time; 'none' = silent renewal (fails if interaction is needed)
    tokenClient.requestAccessToken({ prompt: interactive ? '' : 'none' });
  });
}

async function api(url, opts = {}) {
  if (!isConnected() && isDesktop && desktopCreds) {
    try { await desktopConnect(desktopCreds.clientId, desktopCreds.clientSecret, false); } catch { /* below */ }
  }
  if (!isConnected()) throw new Error('DRIVE_AUTH');
  const res = await fetch(url, {
    ...opts,
    headers: { Authorization: `Bearer ${accessToken}`, ...(opts.headers || {}) },
  });
  if (res.status === 401) { accessToken = null; throw new Error('DRIVE_AUTH'); }
  if (!res.ok) throw new Error(`Drive ${res.status}: ${await res.text()}`);
  return res;
}

/** List all the app files with their sync metadata. */
export async function listFiles() {
  const files = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({
      spaces: 'appDataFolder',
      fields: 'nextPageToken,files(id,name,appProperties,modifiedTime)',
      pageSize: '1000',
    });
    if (pageToken) q.set('pageToken', pageToken);
    const data = await (await api(`${API}/files?${q}`)).json();
    files.push(...data.files);
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return files;
}

export async function download(fileId) {
  return (await api(`${API}/files/${fileId}?alt=media`)).json();
}

/** Create or update a JSON file. appProperties are visible in the listing (timestamps only, no content). */
export async function upload(name, obj, appProperties = {}, fileId = null) {
  const boundary = 'sc' + Math.random().toString(36).slice(2);
  const metadata = fileId ? { appProperties } : { name, parents: ['appDataFolder'], appProperties };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(obj)}\r\n--${boundary}--`;
  const url = fileId
    ? `${UPLOAD}/files/${fileId}?uploadType=multipart&fields=id`
    : `${UPLOAD}/files?uploadType=multipart&fields=id`;
  const res = await api(url, {
    method: fileId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return (await res.json()).id;
}
