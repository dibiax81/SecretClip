// SecretClip — sync with Microsoft OneDrive (personal accounts; Microsoft 365 via the tenant setting).
// Same interface as drive.js: connect / isConnected / disconnect / listFiles / download / upload.
//
// Files live in the app folder (Apps/SecretClip), reached with the Files.ReadWrite.AppFolder
// permission: the app sees only that folder. Unlike Google's hidden appDataFolder the user can
// see it in OneDrive, but it holds only encrypted blobs (vault.json + item-<id>.json).
//
// OneDrive personal has no custom file properties, so the sync metadata that Google keeps in
// appProperties (updatedAt, vaultId) is written in the file name:
//   item-<id>@updatedAt=1731900000000.json      vault@updatedAt=…@vaultId=….json
// listFiles() decodes it back, so sync.js works unchanged.

import { t as T } from './i18n.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const APPROOT = `${GRAPH}/me/drive/special/approot`;
export const DEFAULT_TENANT = 'common';            // personal + work/school accounts
export const DEFAULT_SCOPE = 'Files.ReadWrite.AppFolder';
/** Subfolder of the app folder for vaults other than the first one (vaults.js); '' = the app folder itself. */
let folder = '';
export function setFolder(f) { folder = f || ''; }
const base = () => (folder ? `${APPROOT}:/${encodeURIComponent(folder)}:` : APPROOT);
const pathIn = fileName => (folder ? `${encodeURIComponent(folder)}/${encodeURIComponent(fileName)}` : encodeURIComponent(fileName));

const tauri = window.__TAURI__;
export const isDesktop = !!tauri?.core?.invoke;

let accessToken = null;
let tokenExpiry = 0;
let creds = null;        // { clientId, tenant, scope } for silent renewals
let webRefresh = null;   // web version: refresh token kept only in memory

/** Microsoft client embedded in the desktop build (null = enter the Client ID in the settings). */
export let builtinClient = null;
export async function loadBuiltinClient() {
  if (!isDesktop) return null;
  try { builtinClient = (await tauri.core.invoke('ms_builtin_client')) || null; } catch { builtinClient = null; }
  return builtinClient;
}

function setToken(resp) {
  accessToken = resp.access_token;
  tokenExpiry = Date.now() + Number(resp.expires_in || 3600) * 1000;
}

const norm = c => ({
  clientId: (c.clientId || '').trim(),
  tenant: (c.tenant || '').trim() || DEFAULT_TENANT,
  scope: (c.scope || '').trim() || DEFAULT_SCOPE,
});

export function isConnected() {
  return !!accessToken && Date.now() < tokenExpiry - 60_000;
}

export function disconnect() {
  if (isDesktop && creds) tauri.core.invoke('ms_logout', { clientId: creds.clientId }).catch(() => {});
  creds = null;
  webRefresh = null;
  accessToken = null;
  tokenExpiry = 0;
}

/** Get a token. interactive=false tries without showing the Microsoft sign-in page. */
export async function connect(c, interactive = true) {
  const cfg = norm(c);
  if (!cfg.clientId) throw new Error(T('Inserisci prima il Client ID Microsoft nelle impostazioni'));
  creds = cfg;
  if (isDesktop) {
    const invoke = tauri.core.invoke;
    try {
      setToken(await invoke('ms_refresh', cfg));
    } catch (err) {
      if (!interactive) throw new Error(String(err));
      setToken(await invoke('ms_login', cfg).catch(e => { throw new Error(String(e)); }));
    }
    return;
  }
  if (webRefresh) {
    try { setToken(await webToken(cfg, { grant_type: 'refresh_token', refresh_token: webRefresh })); return; } catch { webRefresh = null; }
  }
  if (!interactive) throw new Error('DRIVE_AUTH');
  await webLogin(cfg);
}

/* ---------- web version: authorization code + PKCE in a popup (app registered as "Single-page application") ---------- */
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomStr = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
const redirectUri = () => new URL('auth-ms.html', location.href).href.split('?')[0];
const authBase = t => `https://login.microsoftonline.com/${encodeURIComponent(t)}/oauth2/v2.0`;

async function webToken(cfg, params) {
  const body = new URLSearchParams({ client_id: cfg.clientId, scope: `${cfg.scope} offline_access`, ...params });
  const res = await fetch(`${authBase(cfg.tenant)}/token`, { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.error || `Microsoft ${res.status}`);
  if (data.refresh_token) webRefresh = data.refresh_token;
  return data;
}

async function webLogin(cfg) {
  const verifier = randomStr(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randomStr(16);
  const url = new URL(`${authBase(cfg.tenant)}/authorize`);
  Object.entries({
    client_id: cfg.clientId, response_type: 'code', redirect_uri: redirectUri(), scope: `${cfg.scope} offline_access`,
    code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account',
  }).forEach(([k, v]) => url.searchParams.set(k, v));
  const popup = window.open(url.href, 'sc-ms-login', 'width=520,height=700');
  if (!popup) throw new Error(T('Il browser ha bloccato la finestra di accesso Microsoft: consenti i popup e riprova'));
  const params = await new Promise((resolve, reject) => {
    const onMsg = e => {
      if (e.origin !== location.origin || e.data?.source !== 'sc-ms') return;
      cleanup(); resolve(e.data);
    };
    const timer = setInterval(() => { if (popup.closed) { cleanup(); reject(new Error(T('Accesso Microsoft annullato'))); } }, 500);
    const cleanup = () => { clearInterval(timer); window.removeEventListener('message', onMsg); };
    window.addEventListener('message', onMsg);
  });
  if (params.state !== state) throw new Error(T('Risposta di accesso non valida'));
  if (params.error) throw new Error(params.error_description || params.error);
  setToken(await webToken(cfg, { grant_type: 'authorization_code', code: params.code, redirect_uri: redirectUri(), code_verifier: verifier }));
}

/* ---------- Microsoft Graph ---------- */
async function api(url, opts = {}) {
  if (!isConnected() && creds) {
    try { await connect(creds, false); } catch { /* below */ }
  }
  if (!isConnected()) throw new Error('DRIVE_AUTH');
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${accessToken}`, ...(opts.headers || {}) } });
  if (res.status === 401) { accessToken = null; throw new Error('DRIVE_AUTH'); }
  if (!res.ok) throw new Error(`OneDrive ${res.status}: ${await res.text()}`);
  return res;
}

/* sync metadata in the file name */
const NAME_RE = /^([A-Za-z0-9._-]+?)((?:@[A-Za-z]+=[A-Za-z0-9_-]+)*)\.json$/;
export function encodeName(name, props = {}) {
  const stem = name.replace(/\.json$/, '');
  const tail = Object.keys(props).sort().map(k => {
    const v = String(props[k]);
    if (!/^[A-Za-z]+$/.test(k) || !/^[A-Za-z0-9_-]+$/.test(v)) throw new Error(T('Metadato di sincronizzazione non valido'));
    return `@${k}=${v}`;
  }).join('');
  return `${stem}${tail}.json`;
}
export function decodeName(fileName) {
  const m = NAME_RE.exec(fileName);
  if (!m) return null;
  const appProperties = {};
  for (const part of m[2].split('@').slice(1)) {
    const i = part.indexOf('=');
    appProperties[part.slice(0, i)] = part.slice(i + 1);
  }
  return { name: `${m[1]}.json`, appProperties };
}

/** List the app files as { id, name, appProperties } (same shape as drive.js). */
export async function listFiles() {
  const best = new Map();
  let url = `${base()}/children?$select=id,name,file&$top=500`;
  while (url) {
    let data;
    try { data = await (await api(url)).json(); } catch (ex) {
      if (folder && /^OneDrive 404/.test(ex.message)) return []; // the vault's subfolder does not exist yet
      throw ex;
    }
    for (const it of data.value || []) {
      if (!it.file) continue;
      const d = decodeName(it.name);
      if (!d) continue;
      const f = { id: it.id, ...d };
      // two copies of the same record (two devices created it at once): keep the most recent
      const prev = best.get(f.name);
      if (!prev || Number(f.appProperties.updatedAt || 0) > Number(prev.appProperties.updatedAt || 0)) best.set(f.name, f);
    }
    url = data['@odata.nextLink'] || '';
  }
  return [...best.values()];
}

export async function download(fileId) {
  return (await api(`${GRAPH}/me/drive/items/${encodeURIComponent(fileId)}/content`)).json();
}

/**
 * Create or update a JSON file. On update the content is written first and the name (with the
 * new updatedAt) after: an interruption in between leaves an older timestamp, so the next sync
 * simply uploads again (never a newer timestamp on older content).
 */
export async function upload(name, obj, appProperties = {}, fileId = null) {
  const fileName = encodeName(name, appProperties);
  const body = JSON.stringify(obj);
  const headers = { 'Content-Type': 'application/json' };
  if (!fileId) {
    const res = await api(`${APPROOT}:/${pathIn(fileName)}:/content?@microsoft.graph.conflictBehavior=replace`,
      { method: 'PUT', headers, body });
    return (await res.json()).id;
  }
  const item = `${GRAPH}/me/drive/items/${encodeURIComponent(fileId)}`;
  await api(`${item}/content`, { method: 'PUT', headers, body });
  await api(item, {
    method: 'PATCH', headers,
    body: JSON.stringify({ name: fileName, '@microsoft.graph.conflictBehavior': 'replace' }),
  });
  return fileId;
}
