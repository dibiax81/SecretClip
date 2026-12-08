// SecretClip — interface logic
import * as C from './crypto.js';
import * as db from './db.js';
import * as drive from './drive.js';
import * as onedrive from './onedrive.js';
import * as cloud from './cloud.js';
import * as filestore from './filestore.js';
import { sync, fetchRemoteVault, fetchStub } from './sync.js';
import { recognize, terminate as ocrTerminate } from './ocr.js';
import { initBlocks } from './blocks.js';
import { linkify, initLinkMenu } from './links.js';
import { parseQuery, plainTerms, matches as queryMatches, checklistStats, fold, HELP as SEARCH_HELP } from './search.js';
import { initSecureClipboard } from './clipboard.js';
import { BUILTIN as BUILTIN_TEMPLATES, fill as fillTemplate } from './templates.js';
import { initNoteLinks, NOTE_HREF_RE } from './notelinks.js';
import { icon, applyIcons } from './icons.js';
import { diff, diffHtml, diffStats, htmlToPlain } from './diff.js';
import { initEmbeds, LANG_RE } from './embeds.js';
import * as bio from './bio.js';
import { buildDial, buildMiniDial, setDial, dialSuccess, statusRing, pulse } from './dial.js';
import * as importers from './importers.js';
import { t as T, tp as Tp, lang, locale, langPref, setLang, translateDom } from './i18n.js';
import { initPanes } from './panes.js';
import { initFeatures } from './features.js';
import { initVaultExtras } from './vault-extras.js';
import { mergeHtml, pick3 } from './merge.js';
import { initPaste } from './paste.js';
import { initPalette } from './palette.js';
import { initTasks } from './tasks.js';
import { initRecovery } from './recovery.js';
import { initVaults } from './vaultsui.js';
import * as vaults from './vaults.js';
import { vk } from './vaults.js';
import { initViews } from './views.js';
import { initMedia } from './media.js';
import { initTargets } from './targets.js';
import { initAudio } from './audio.js';
import { initWebClip } from './webclip.js';
import { initSpaces } from './spaces.js';

/* ---------- theme (light / dark / automatic) and platform ---------- */
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const themePref = () => { try { return localStorage.getItem('sc.theme') || 'auto'; } catch { return 'auto'; } };
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const p = themePref();
  const dark = p === 'dark' || (p === 'auto' && darkMq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  // desktop: native title bar in the same theme (null = follow the system)
  try { window.__TAURI__?.window.getCurrentWindow().setTheme(p === 'auto' ? null : p).catch(() => {}); } catch { /* not available */ }
}
applyTheme();
darkMq.addEventListener('change', applyTheme);
if (IS_MAC) document.body.classList.add('mac');

/* Notebook colours (chosen per notebook; default derived from the id) */
const NB_COLORS = ['#3B82F6', '#F97316', '#16A34A', '#DB2777', '#0D9488', '#7C3AED', '#D97706', '#64748B'];
const NB_COLORS_DARK = { '#3B82F6': '#60A5FA', '#F97316': '#FB923C', '#16A34A': '#4ADE80', '#DB2777': '#F472B6',
  '#0D9488': '#2DD4BF', '#7C3AED': '#A78BFA', '#D97706': '#FBBF24', '#64748B': '#94A3B8' };
function nbBase(nb) {
  if (NB_COLORS.includes(nb.color)) return nb.color;
  let h = 0; for (const ch of nb.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return NB_COLORS[h % NB_COLORS.length];
}
function nbColor(nbOrId) {
  const nb = typeof nbOrId === 'string' ? state.items.get(nbOrId) : nbOrId;
  if (!nb) return 'var(--muted)';
  const c = nbBase(nb);
  return document.documentElement.dataset.theme === 'dark' ? NB_COLORS_DARK[c] : c;
}
const nbDot = nbOrId => { const d = el('span', { class: 'nb-dot' }); d.style.setProperty('--nb', nbColor(nbOrId)); return d; };
/** Text without leading emoji (labels that now get a vector icon). */
const noEmoji = t => String(t).replace(/^[\p{Extended_Pictographic}☀-➿️‍\s]+/u, '');
const withIcon = (name, text, size = 17) => el('span', {}, icon(name, size), el('span', {}, noEmoji(text)));

const $ = s => document.querySelector(s);
const state = {
  key: null,          // AES-GCM master key, non-extractable, only in RAM
  meta: null,         // vault metadata (salt, encrypted master key)
  items: new Map(),   // id -> decrypted object {id, type, updatedAt, ...}
  textCache: new Map(),
  currentNb: '__all',
  currentId: null,
  query: '',
  saveTimer: null,
  syncTimer: null,
  syncing: false,
  lastActivity: Date.now(),
  noteKeys: new Map(),  // protected note id -> note key (only while unlocked)
  nbKeys: new Map(),    // protected notebook id -> notebook key (only while unlocked)
  revTimes: new Map(),  // note id -> [timestamps of the saved versions] (from the ids, without decrypting)
  attCache: new Map(),  // attachment id -> decrypted bytes (only in RAM)
  plainHtml: new Map(), // protected note id -> decrypted content (only in RAM, never stored like this)
  pendingQuick: false,  // quick note requested while the vault was locked: it opens after unlocking
  pickingFile: false,   // file picker open: don't lock for "app in the background"
  hiddenAt: 0,
  decoy: false,         // unlocked with the decoy password (see crypto.js createDecoy): only the decoy items are visible
  decoyKey: null,       // real vault: the decoy key, to recognise (and skip) the decoy items without reporting them as damaged
};
const TRASH_DAYS = 30;
/** Modules added at the end of this file (palette, tasks, home…): filled before the first unlock. */
const ext = {};

const settings = {
  // A Google client embedded in the build wins over the one typed in the settings.
  get clientId() { return drive.builtinClient?.clientId || localStorage.getItem('sc.clientId') || ''; },
  set clientId(v) { localStorage.setItem('sc.clientId', v.trim()); },
  /** minutes of inactivity before locking; 0 = never */
  get autolock() { const v = localStorage.getItem('sc.autolock'); return v == null ? 5 : Number(v); },
  set autolock(v) { localStorage.setItem('sc.autolock', String(v)); },
  get driveLinked() { return localStorage.getItem(vk('sc.driveLinked')) === '1'; },
  set driveLinked(v) { localStorage.setItem(vk('sc.driveLinked'), v ? '1' : '0'); },
  get clientSecret() { return drive.builtinClient ? drive.builtinClient.clientSecret : localStorage.getItem('sc.clientSecret') || ''; },
  set clientSecret(v) { localStorage.setItem('sc.clientSecret', v.trim()); },
  // Microsoft OneDrive: client embedded in the build (desktop) or typed in; tenant/permission can be
  // changed in the settings for a Microsoft 365 organisation even with the embedded client.
  get msClientId() { return onedrive.builtinClient?.clientId || localStorage.getItem('sc.msClientId') || ''; },
  set msClientId(v) { localStorage.setItem('sc.msClientId', v.trim()); },
  get msTenant() { return localStorage.getItem('sc.msTenant') || onedrive.builtinClient?.tenant || onedrive.DEFAULT_TENANT; },
  set msTenant(v) { v = v.trim(); v ? localStorage.setItem('sc.msTenant', v) : localStorage.removeItem('sc.msTenant'); },
  get msScope() { return localStorage.getItem('sc.msScope') || onedrive.builtinClient?.scope || onedrive.DEFAULT_SCOPE; },
  set msScope(v) { localStorage.setItem('sc.msScope', v); },
  get clipSecs() { const v = localStorage.getItem('sc.clipSecs'); return v == null ? 30 : Number(v); },
  set clipSecs(v) { localStorage.setItem('sc.clipSecs', String(v)); },
  /** seconds in the background before locking: -1 = never, 0 = immediately */
  get lockHide() { const v = localStorage.getItem('sc.lockHide'); return v == null ? 60 : Number(v); },
  set lockHide(v) { localStorage.setItem('sc.lockHide', String(v)); },
  /** attachment pieces (images, PDFs) downloaded only when opened: lighter sync, but they need a connection */
  get lazyAtt() { return localStorage.getItem('sc.lazyAtt') !== '0'; },
  set lazyAtt(v) { localStorage.setItem('sc.lazyAtt', v ? '1' : '0'); },
  get quickKey() { const v = localStorage.getItem('sc.quickKey'); return v == null ? 'CommandOrControl+Alt+N' : v; },
  set quickKey(v) { localStorage.setItem('sc.quickKey', v.trim()); },
};

/* ---------- cloud service (Google Drive / OneDrive) ---------- */
/** Sign in to the chosen service. interactive=false: only silent renewal. */
function cloudConnect(interactive) {
  if (cloud.isStore(cloud.provider())) return cloud.connectStore(interactive);
  return cloud.provider() === 'onedrive'
    ? onedrive.connect({ clientId: settings.msClientId, tenant: settings.msTenant, scope: settings.msScope }, interactive)
    : drive.connect(settings.clientId, interactive, settings.clientSecret);
}
const cloudConfigured = () => (cloud.isStore(cloud.provider()) ? filestore.configured(cloud.provider()) : cloud.provider() === 'onedrive' ? !!settings.msClientId : !!settings.clientId);
const signInMsg = () => (cloud.isStore(cloud.provider()) ? T('Connessione a {0}…', cloud.label()) : drive.isDesktop ? T('Completa l\'accesso nel browser che si è aperto…') : T('Connessione a {0}…', cloud.label()));

/* ---------- UI helpers ---------- */
function show(name) {
  for (const s of ['setup', 'lock', 'app']) $('#screen-' + s).hidden = s !== name;
  if (name === 'lock') {
    setDial($('#lock-dial'), '');
    const m = settings.autolock;
    $('#lock-foot').textContent = m === 0 ? T('Cifrato sul dispositivo · blocco automatico per inattività disattivato')
      : m === 1 ? T('Cifrato sul dispositivo · blocco automatico dopo 1 minuto')
      : T('Cifrato sul dispositivo · blocco automatico dopo {0} minuti', m);
  } else if (name === 'setup') setDial($('#setup-dial'), '');
}
let toastTimer;
/** Temporary message; action = { label, fn } adds a button (e.g. "Undo"). */
function toast(msg, ms = 3000, action = null) {
  const t = $('#toast');
  t.replaceChildren(msg);
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-act';
    b.textContent = action.label;
    b.addEventListener('click', () => { t.hidden = true; action.fn(); });
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}
const fmtDate = ts => new Date(ts).toLocaleString(locale, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/* ---------- HTML sanitising (pasted and loaded content) ---------- */
const ALLOWED = new Set(['P','DIV','BR','SPAN','B','STRONG','I','EM','U','S','STRIKE','DEL','H1','H2','H3','H4','UL','OL','LI',
  'PRE','CODE','BLOCKQUOTE','A','IMG','TABLE','THEAD','TBODY','TR','TD','TH','HR','SUB','SUP','MARK']);
const DROP = new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','LINK','META','SVG','MATH','FORM','INPUT','BUTTON',
  'TEXTAREA','SELECT','NOSCRIPT','TEMPLATE','VIDEO','AUDIO','CANVAS','FRAME','FRAMESET','BASE']);
const SAFE_CLASSES = new Set(['checklist', 'checked', 'ocr-text', 'note-link', 'math', 'math-block', 'mermaid-block',
  'secret', 'pdf-att', 'pdf-thumb', 'pdf-name', 'pdf-meta', 'totp', 'audio-att',
  // highlighter (<mark>) and text colour (<span>), see features.js
  'hl-yellow', 'hl-green', 'hl-blue', 'hl-pink', 'hl-orange', 'tc-red', 'tc-orange', 'tc-green', 'tc-blue', 'tc-purple', 'tc-gray']);
const ATT_ID_RE = /^a-[0-9a-f]{24}$/;

function cleanNode(node) {
  for (const child of [...node.children]) {
    const tag = child.tagName;
    if (DROP.has(tag)) { child.remove(); continue; }
    cleanNode(child);
    if (!ALLOWED.has(tag)) { child.replaceWith(...child.childNodes); continue; }
    for (const attr of [...child.attributes]) {
      const n = attr.name.toLowerCase(), v = attr.value.trim();
      let keep = false;
      if (n === 'href' && tag === 'A') keep = /^(https?:|mailto:)/i.test(v) || NOTE_HREF_RE.test(v);
      else if (n === 'src' && tag === 'IMG') keep = /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(v);
      else if (n === 'data-ocr' && tag === 'IMG') { if (v.length > 20000) child.setAttribute(attr.name, v.slice(0, 20000)); keep = true; }
      else if (n === 'data-ink' && tag === 'IMG') keep = v.length <= 600000 && v.startsWith('{'); // strokes of a hand drawing (media.js)
      else if (n === 'alt' || n === 'colspan' || n === 'rowspan') keep = true;
      else if (n === 'data-lang' && tag === 'PRE') keep = LANG_RE.test(v);
      else if (n === 'data-tex' && (tag === 'SPAN' || tag === 'DIV')) keep = v.length <= 5000;
      else if (n === 'data-src' && tag === 'DIV') keep = v.length <= 20000;
      else if (n === 'data-secret' && tag === 'SPAN') keep = v.length <= 200000 && /^[A-Za-z0-9+/=]+$/.test(v);
      else if (n === 'data-att' && (tag === 'DIV' || tag === 'IMG')) keep = ATT_ID_RE.test(v);
      else if (n === 'data-totp' && tag === 'DIV') keep = v.length <= 2000 && (/^otpauth:\/\/totp\//i.test(v) || /^[A-Z2-7=\s]+$/i.test(v));
      else if (n === 'data-label' && tag === 'DIV') keep = v.length <= 120;
      else if ((n === 'data-name' || n === 'data-size' || n === 'data-pages') && tag === 'DIV') keep = v.length <= 300;
      else if (n === 'data-dur' && tag === 'DIV') keep = /^\d{1,6}$/.test(v);
      else if (n === 'data-mime' && tag === 'DIV') keep = /^audio\/[\w.+-]{1,40}$/.test(v);
      else if (n === 'data-ocr' && tag === 'DIV') { if (v.length > 200000) child.setAttribute(attr.name, v.slice(0, 200000)); keep = true; }
      else if (n === 'class') {
        const cls = v.split(/\s+/).filter(c => SAFE_CLASSES.has(c));
        if (cls.length) { child.setAttribute('class', cls.join(' ')); continue; }
      }
      if (!keep) child.removeAttribute(attr.name);
    }
    if (tag === 'A' && !NOTE_HREF_RE.test(child.getAttribute('href') || '')) {
      child.setAttribute('rel', 'noopener noreferrer'); child.setAttribute('target', '_blank');
    }
  }
}
function sanitize(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html'); // inert document: no script is executed
  cleanNode(doc.body);
  return doc.body.innerHTML;
}
function htmlToText(html) {
  const spaced = (html || '').replace(/<(br|\/p|\/div|\/li|\/h\d|\/blockquote|\/pre|\/td)\b[^>]*>/gi, ' $&');
  const body = new DOMParser().parseFromString(spaced, 'text/html').body;
  // hidden but searchable text: OCR of images and PDFs, PDF names, sources of formulas and diagrams
  const ocr = [...body.querySelectorAll('[data-ocr], [data-name], [data-tex], [data-src]')]
    .map(i => [i.getAttribute('data-name'), i.getAttribute('data-ocr'), i.getAttribute('data-tex'), i.getAttribute('data-src')].filter(Boolean).join(' ')).join(' ');
  const norm = t => (t || '').replace(/\s+/g, ' ').trim();
  return { text: norm(body.textContent), ocr: norm(ocr) };
}
/** Visible text and hidden OCR text of the note (cached until the note changes). */
function noteTexts(n) {
  let t = state.textCache.get(n.id);
  const html = readableHtml(n);
  const ts = n.updatedAt + (n.protected ? ':' + html.length : '');
  if (!t || t.ts !== ts) { t = { ts, ...htmlToText(html) }; state.textCache.set(n.id, t); }
  return t;
}

/* ---------- data ---------- */
async function loadItems() {
  state.items.clear();
  let bad = 0;
  state.revTimes.clear();
  for (const rec of await db.getAllItems()) {
    if (rec.deleted) continue;
    // earlier versions and attachment chunks: decrypted only when needed
    const rv = rec.id.match(/^r-([0-9a-f]{24})-(\d+)$/);
    if (rv) { const l = state.revTimes.get(rv[1]) || []; l.push(Number(rv[2])); state.revTimes.set(rv[1], l); continue; }
    if (rec.id.startsWith('c-')) continue;
    try {
      const obj = await C.decryptJSON(state.key, rec.id, rec);
      state.items.set(rec.id, { ...obj, id: rec.id, updatedAt: rec.updatedAt });
    } catch {
      // items of the other vault (decoy ↔ real) are expected and stay silent
      if (state.decoy) continue;
      if (state.decoyKey) { try { await C.decryptJSON(state.decoyKey, rec.id, rec); continue; } catch { /* really damaged */ } }
      bad++;
    }
  }
  if (ext.spaces && !state.decoy) await ext.spaces.loadInto(state.items, state.revTimes);
  if (bad) toast(Tp(bad, '1 elemento non decifrabile (danneggiato o di un altro archivio)', '{0} elementi non decifrabili (danneggiati o di un altro archivio)'), 6000);
}

/* Where a record lives: the private vault (db + master key) or a shared notebook (spaces.js: its own
 * database, storage and notebook key). Notes, notebooks and attachments of a shared notebook go there. */
const spaceRt = sp => (sp && ext.spaces ? ext.spaces.route(sp) : null);
const homeOf = r => (r ? { dbx: r.db, key: r.key } : { dbx: db, key: state.key });

async function saveItem(obj) {
  const { id, updatedAt: _u, _space: _s, ...payload } = obj;
  const updatedAt = Date.now();
  const sp = ext.spaces ? ext.spaces.target(obj) : null;
  const dest = spaceRt(sp);
  const { dbx, key } = homeOf(dest);
  const enc = await C.encryptJSON(key, id, payload);
  await dbx.putItem({ id, ...enc, updatedAt, deleted: false, dirty: true });
  // moved between the private vault and a shared notebook: tombstone where it was
  const prev = state.items.get(id);
  const prevSp = prev?._space || null, nowSp = dest ? sp : null;
  if (prev && prevSp !== nowSp) await homeOf(spaceRt(prevSp)).dbx.putItem({ id, iv: '', ct: '', updatedAt, deleted: true, dirty: true });
  const saved = { ...obj, updatedAt };
  if (nowSp) saved._space = nowSp; else delete saved._space;
  state.items.set(id, saved);
  if (nowSp || prevSp) scheduleSpaceSync();
  scheduleSync();
  return saved;
}

async function deleteItem(id) {
  const sp = state.items.get(id)?._space || ext.spaces?.targetRaw(id) || null;
  await homeOf(spaceRt(sp)).dbx.putItem({ id, iv: '', ct: '', updatedAt: Date.now(), deleted: true, dirty: true }); // tombstone
  state.items.delete(id);
  if (sp) scheduleSpaceSync();
  scheduleSync();
}

/** Save an encrypted item without keeping it in memory (versions, attachment chunks). */
async function saveRaw(id, payload) {
  const r = spaceRt(ext.spaces?.targetRaw(id));
  const { dbx, key } = homeOf(r);
  const enc = await C.encryptJSON(key, id, payload);
  await dbx.putItem({ id, ...enc, updatedAt: Date.now(), deleted: false, dirty: true });
  if (r) scheduleSpaceSync();
  scheduleSync();
}
async function loadRaw(id) {
  const r = spaceRt(ext.spaces?.targetRaw(id));
  const { dbx, key } = homeOf(r);
  let rec = await dbx.getItem(id);
  if (rec?.stub) {
    // attachment piece not downloaded yet ("download when needed"): fetch it from the cloud now
    const store = r ? r.store : cloud;
    if (!store.isConnected()) throw new Error(T('Allegato non ancora scaricato: collegati a {0} e riprova', r ? store.label() : cloud.label()));
    rec = await fetchStub(rec, r ? { db: r.db, drive: r.store } : {});
  }
  if (!rec || rec.deleted) return null;
  return C.decryptJSON(key, id, rec);
}

/* ---------- keys of protected notes ----------
 * A note can be protected by ITS OWN password (protected.salt) or by its notebook's (protected.nb).
 */
const keyOf = n => (n?.protected?.nb ? state.nbKeys.get(n.protected.nb) : state.noteKeys.get(n?.id));
const isOpenable = n => !n?.protected || !!keyOf(n);
/** Plain content of the note (null if protected and locked). */
async function plainOf(n) {
  if (!n.protected) return n.html || '';
  if (state.plainHtml.has(n.id)) return state.plainHtml.get(n.id);
  const k = keyOf(n);
  if (!k) return null;
  const { html } = await C.decryptJSON(k, n.protected.aad || 'note:' + n.id, n.protected);
  state.plainHtml.set(n.id, html);
  return html;
}
/** Fields to save for the html content, honouring the protection (of the note or of the destination notebook). */
async function contentFields(n, html, notebookId) {
  const nb = notebookId ? state.items.get(notebookId) : null;
  if (n.protected && !n.protected.nb) { // own password: it stays that way everywhere
    const inner = await C.encryptJSON(state.noteKeys.get(n.id), n.protected.aad || 'note:' + n.id, { html });
    return { html: '', protected: { ...n.protected, ...inner } };
  }
  if (nb?.protected) {
    const k = state.nbKeys.get(nb.id);
    if (!k) throw new Error(T("Il quaderno “{0}” è protetto: sbloccalo prima", nb.name));
    const aad = 'note:' + n.id;
    const inner = await C.encryptJSON(k, aad, { html });
    return { html: '', protected: { nb: nb.id, aad, ...inner } };
  }
  return { html, protected: undefined };
}

const notebooks = () => [...state.items.values()].filter(i => i.type === 'notebook')
  .sort((a, b) => a.name.localeCompare(b.name, 'it'));
const allNotes = () => [...state.items.values()].filter(i => i.type === 'note');
/** Active notes (not in the trash), most recent first. */
const isHiddenConflict = n => { const o = n.conflictOf && state.items.get(n.conflictOf); return !!o && o.type === 'note' && !o.trashedAt; };
const notes = () => allNotes().filter(n => !n.trashedAt && !isHiddenConflict(n)).sort((a, b) => b.updatedAt - a.updatedAt);
const trashedNotes = () => allNotes().filter(n => n.trashedAt).sort((a, b) => b.trashedAt - a.trashedAt);
const templates = () => [...state.items.values()].filter(i => i.type === 'template')
  .sort((a, b) => a.name.localeCompare(b.name, 'it'));
const savedSearches = () => [...state.items.values()].filter(i => i.type === 'search')
  .sort((a, b) => a.name.localeCompare(b.name, 'it'));
/** All the tags of the active notes with their note count. */
function allTags() {
  const m = new Map();
  for (const n of notes()) for (const t of n.tags || []) {
    const k = fold(t);
    const cur = m.get(k) || { name: t, count: 0 };
    cur.count++; m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'it'));
}
/** Readable HTML of the note (also of protected notes, if unlocked). */
const readableHtml = n => (n.protected ? state.plainHtml.get(n.id) || '' : n.html || '');

/* ---------- startup, creation, unlock ---------- */
async function init() {
  if (drive.isDesktop) document.body.classList.add('desktop');
  else if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  state.meta = await db.getMeta('vault');
  // Desktop build with embedded Google client: plain "sign in with Google", no Client ID fields.
  if (await drive.loadBuiltinClient()) document.body.classList.add('google-builtin');
  if (await onedrive.loadBuiltinClient()) document.body.classList.add('ms-builtin');
  $('#sync-name').textContent = cloud.label();
  $('#setup-client-id').value = settings.clientId;
  $('#setup-client-secret').value = settings.clientSecret;
  if (state.meta) { show('lock'); $('#unlock-pass').focus(); refreshBioUi(); ext.recovery?.refreshLock(); } else show('setup');
  const sh = await db.getMeta('pendingShare');
  if (sh?.length && state.meta) $('#unlock-error').textContent = T('📥 Contenuto condiviso in arrivo: sblocca per salvarlo come nota');
}

function strengthScore(p) {
  let s = Math.min(p.length, 20) / 20 * 60;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s += 10;
  if (/\d/.test(p)) s += 10;
  if (/[^A-Za-z0-9]/.test(p)) s += 20;
  return Math.min(100, s);
}
$('#new-pass').addEventListener('input', e => {
  const s = strengthScore(e.target.value);
  const color = s < 40 ? '#c0392b' : s < 70 ? '#e1a100' : '#2e9d5b';
  $('#strength').style.background = `linear-gradient(90deg, ${color} ${s}%, var(--line) ${s}%)`;
});

$('#form-create').addEventListener('submit', async e => {
  e.preventDefault();
  const p1 = $('#new-pass').value, p2 = $('#new-pass2').value;
  const err = $('#setup-error');
  if (p1 !== p2) { err.textContent = T('Le password non coincidono'); setDial($('#setup-dial'), 'error'); return; }
  if (p1.length < 8) { err.textContent = T('Minimo 8 caratteri (meglio una frase lunga)'); setDial($('#setup-dial'), 'error'); return; }
  err.textContent = T('Creazione archivio…');
  setDial($('#setup-dial'), 'busy');
  state.meta = await C.createVault(p1);
  await db.setMeta('vault', state.meta);
  state.key = await C.unlockVault(state.meta, p1);
  $('#new-pass').value = $('#new-pass2').value = '';
  err.textContent = '';
  await dialSuccess($('#setup-dial'));
  await afterUnlock();
  if (!notebooks().length) await saveItem({ id: C.randomId(), type: 'notebook', name: T('Generale') });
  renderAll();
  ext.recovery?.offerKit(p1).catch(ex => console.warn('recovery offer', ex)); // a forgotten password without a kit loses everything
});

async function restoreFrom(p) {
  const err = $('#setup-error');
  try {
    if (p === 'google' && !drive.builtinClient) {
      const cid = $('#setup-client-id').value.trim();
      if (!cid) throw new Error(T('Inserisci il Google Client ID'));
      settings.clientId = cid;
      settings.clientSecret = $('#setup-client-secret').value;
    }
    if (p === 'onedrive' && !onedrive.builtinClient) {
      const cid = $('#setup-ms-client-id').value.trim();
      if (!cid) throw new Error(T('Inserisci prima il Client ID Microsoft nelle impostazioni'));
      settings.msClientId = cid;
    }
    cloud.setProvider(p);
    $('#sync-name').textContent = cloud.label();
    if (cloud.isStore(p) && !filestore.configured(p)) throw new Error(T('Configura prima {0}', cloud.label(p)));
    err.textContent = signInMsg();
    await cloudConnect(true);
    settings.driveLinked = true;
    const remote = await fetchRemoteVault();
    if (!remote) throw new Error(T('Nessun archivio SecretClip trovato su {0}', cloud.label()));
    await db.setMeta('vault', remote);
    state.meta = remote;
    err.textContent = '';
    show('lock');
    ext.recovery?.refreshLock();
    toast(T('Archivio trovato: inserisci la password per sbloccarlo'));
  } catch (ex) { err.textContent = ex.message; }
}
$('#btn-restore').addEventListener('click', () => restoreFrom('google'));
$('#btn-restore-ms').addEventListener('click', () => restoreFrom('onedrive'));

/* First-run screen: open an encrypted backup (.zip / .json from "Settings → Encrypted backup") saved on this device.
 * The backup becomes the vault as it was: same password, same kit, same notes. Only offered while no vault exists
 * here, so it never replaces one. (Inside an open vault, Import only accepts backups of that same vault.) */
async function restoreFromFile(file) {
  const err = $('#setup-error');
  try {
    if (await db.getMeta('vault')) throw new Error(T('Su questo dispositivo esiste già un archivio'));
    err.textContent = T('Lettura del backup…');
    const data = (await importers.parseFiles([file])).backups[0];
    if (data?.app !== 'secretclip' || !data.meta?.vaultId || !Array.isArray(data.items)) {
      throw new Error(T('Il file non è un backup di SecretClip: serve il .zip (o .json) creato con «Backup cifrato».'));
    }
    // items first, then the vault header: if something stops halfway, the setup screen simply shows again
    await db.putItems(data.items.map(({ id, iv, ct, updatedAt, deleted }) => ({ id, iv, ct, updatedAt, deleted, dirty: true })));
    await db.setMeta('vault', data.meta);
    state.meta = data.meta;
    err.textContent = '';
    show('lock');
    refreshBioUi();
    ext.recovery?.refreshLock();
    $('#unlock-pass').focus();
    toast(T('Backup aperto ({0}): inserisci la password dell\'archivio di quel backup.', fmtDate(data.exportedAt || Date.now())), 6000);
  } catch (ex) { err.textContent = ex.message; }
}
{
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.zip,.json,application/zip,application/json', hidden: true });
  input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; if (f) restoreFromFile(f); });
  const btn = el('button', { type: 'button', class: 'vault-ghost', id: 'btn-restore-file', onclick: () => input.click() },
    icon('folder-input', 18), el('span', {}, T('Apri un backup salvato su questo dispositivo…')));
  $('#setup-error').before(btn, input);
}

$('#form-unlock').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#btn-unlock'), err = $('#unlock-error'), dial = $('#lock-dial');
  btn.disabled = true; err.textContent = '';
  setDial(dial, 'busy'); // spins while the key is derived
  try {
    state.meta = await db.getMeta('vault');
    const un = await C.unlockAny(state.meta, $('#unlock-pass').value);
    state.key = un.key; state.decoy = un.decoy;
  } catch (ex) {
    setDial(dial, 'error'); // red + shake
    err.textContent = ex.message;
    $('#unlock-pass').select();
    btn.disabled = false;
    return;
  }
  $('#unlock-pass').value = '';
  setPassVisible(false);
  await dialSuccess(dial); // green + quick turn
  try { await afterUnlock(); } catch (ex) { toast(ex.message, 6000); } finally { btn.disabled = false; }
});

async function afterUnlock() {
  state.decoyKey = state.decoy ? null : await C.decoyKeyFromMain(state.meta, state.key);
  await loadItems();
  state.lastActivity = Date.now();
  state.hiddenAt = 0;
  await purgeOldTrash();
  await gcAttachments();
  show('app');
  renderAll();
  updateSyncStatus();
  checkReminders(); // including those that fell due while the app was closed
  if (state.pendingQuick) { state.pendingQuick = false; quickNote(); }
  for (const f of ext.onUnlock || []) { try { await f(); } catch (ex) { console.warn('unlock hook', ex); } }
  processShares().catch(ex => toast(T('Contenuto condiviso: ') + ex.message, 6000));
  if (settings.driveLinked && cloudConfigured()) {
    try {
      if (!cloud.isConnected()) await cloudConnect(false);
      doSync();
    } catch { updateSyncStatus(T('Drive: premi Sincronizza per riconnettere')); }
  }
}

async function lock() {
  if (!state.key) return;
  await flushSave();
  secureClip.clearNow();
  ocrTerminate();
  linkMenu.close();
  noteLinks.close();
  closeMenus();
  bgQueued.clear(); bgPending = 0; updateOcrBadge();
  selectedImg = null;
  blocks.clear();
  features.closeAll();
  state.sel.clear();
  for (const u of state.imgUrls.values()) URL.revokeObjectURL(u);
  state.imgUrls.clear();
  state.key = null;
  state.decoy = false; state.decoyKey = null;
  state.items.clear();
  state.textCache.clear();
  state.noteKeys.clear();
  state.nbKeys.clear();
  state.plainHtml.clear();
  state.attCache.clear();
  state.currentId = null;
  $('#editor').innerHTML = '';
  $('#note-title').value = '';
  $('#note-list').innerHTML = '';
  $('#nb-list').innerHTML = '';
  for (const id of ['#tag-list', '#ss-list', '#backlinks', '#note-nb', '#editor-foot', '#tag-chips']) $(id)?.replaceChildren();
  // every open dialog (version history, conflicts, PDF viewer, formula/diagram editor, note password…)
  // sits in the top layer and would stay visible over the lock screen with decrypted content
  for (const d of document.querySelectorAll('dialog')) {
    if (d.open) d.close();
    if (d.classList.contains('pdf-viewer')) d.remove();
    for (const i of d.querySelectorAll('input[type="password"], .embed-dlg textarea')) i.value = '';
    if (d.classList.contains('embed-dlg')) d.querySelectorAll('textarea, input[type="text"]').forEach(i => { i.value = ''; });
  }
  show('lock');
  $('#unlock-pass').focus();
  refreshBioUi();
  ext.recovery?.refreshLock();
  for (const f of ext.onLock || []) f();
}
$('#btn-lock').addEventListener('click', lock);

/* ---------- auto-lock on inactivity ---------- */
for (const ev of ['mousemove', 'keydown', 'touchstart', 'scroll', 'click']) {
  document.addEventListener(ev, () => { state.lastActivity = Date.now(); }, { passive: true, capture: true });
}
setInterval(() => {
  if (state.key && settings.autolock > 0 && Date.now() - state.lastActivity > settings.autolock * 60_000) lock();
  if (state.key && state.hiddenAt && settings.lockHide >= 0 && Date.now() - state.hiddenAt >= settings.lockHide * 1000) lock();
}, 10_000);

/* ---------- lock when the app goes to the background ----------
 * Minimised, app switch on the phone, tab switch in the browser.
 * It doesn't fire while a file picker is open (photos, images, backups).
 */
function appHidden() {
  if (!state.key || state.pickingFile || settings.lockHide < 0) return;
  if (!state.hiddenAt) state.hiddenAt = Date.now();
  if (settings.lockHide === 0) lock();
}
function appVisible() {
  if (state.hiddenAt && state.key && settings.lockHide >= 0 && Date.now() - state.hiddenAt >= settings.lockHide * 1000) lock();
  state.hiddenAt = 0;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) appHidden(); else appVisible(); });
if (drive.isDesktop) {
  // the webview doesn't always report minimising as "page hidden": ask the window
  try {
    const win = window.__TAURI__.window.getCurrentWindow();
    let wasMin = false;
    win.onResized(async () => {
      const min = await win.isMinimized().catch(() => false);
      if (min && !wasMin) appHidden(); else if (!min && wasMin) appVisible();
      wasMin = min;
    });
  } catch { /* window API not available */ }
}
/** Open the file picker without triggering the "background" lock (on phones the page gets hidden). */
function pickFile(input) {
  state.pickingFile = true;
  const done = () => { setTimeout(() => { state.pickingFile = false; state.hiddenAt = 0; }, 500); };
  input.addEventListener('change', done, { once: true });
  input.addEventListener('cancel', done, { once: true });
  window.addEventListener('focus', done, { once: true });
  input.click();
}

/* ---------- rendering ---------- */
function renderAll() { renderSidebar(); renderList(); renderNbSelect(); saveReminderSchedule(); for (const f of ext.afterRender || []) f(); }

function renderSidebar() {
  const all = notes();
  const allBtn = document.querySelector('[data-nb="__all"]');
  allBtn.classList.toggle('active', state.currentNb === '__all' && !activeSearchId() && !activeTag());
  allBtn.replaceChildren(withIcon('notes', T('📒 Tutte le note')), el('span', { class: 'count' }, String(all.length)));

  // Notebooks as a tree (sub-notebooks), with drag and drop of notes and notebooks
  const list = $('#nb-list');
  list.replaceChildren();
  const collapsed = collapsedNbs();
  const addNode = (nb, depth) => {
    const kids = nbChildren(nb.id);
    const ids = nbSubtree(nb.id);
    const count = all.filter(n => ids.has(n.notebookId)).length;
    const active = state.currentNb === nb.id;
    const closed = collapsed.has(nb.id);
    const lockIcon = nb.protected ? icon(state.nbKeys.has(nb.id) ? 'lock-open' : 'lock', 13) : null;
    const btn = el('button', {
      class: 'nav-item nb-item' + (active ? ' active' : ''), draggable: 'true', 'data-nb-id': nb.id,
      style: `padding-left:${10 + depth * 14}px`, onclick: () => selectNb(nb.id),
    },
      el('span', { class: 'nb-label' },
        el('span', { class: 'nb-tog' + (kids.length ? '' : ' none'), title: closed ? T('Espandi') : T('Comprimi'),
          onclick: e => { e.stopPropagation(); if (kids.length) toggleNb(nb.id); } }, kids.length ? icon(closed ? 'chevron-right' : 'chevron-down', 13) : ''),
        nbDot(nb), el('span', { class: 'nb-name' }, nb.name), lockIcon, nb.spaceRoot ? el('span', { class: 'nb-shared', title: T('Quaderno condiviso, cifrato end-to-end') }, icon('users', 12)) : null),
      active
        ? el('span', { class: 'nb-acts' },
            el('span', { class: 'count', title: T('Nuovo sottoquaderno'), onclick: e => { e.stopPropagation(); addNb(nb.id); } }, icon('plus', 14)),
            el('span', { class: 'count', title: T('Colore del quaderno'), onclick: e => { e.stopPropagation(); nbColorMenu(nb, e.currentTarget); } }, icon('palette', 14)),
            el('span', { class: 'count', title: ext.spaces?.isShared(nb) ? T('Membri del quaderno condiviso') : T('Condividi il quaderno (cifrato end-to-end)'), onclick: e => { e.stopPropagation(); ext.spaces?.isShared(nb) ? ext.spaces.openMembers(ext.spaces.spaceOfNb(nb.id)) : ext.spaces?.share(nb); } }, icon('users', 14)),
            el('span', { class: 'count', title: T('Password del quaderno'), onclick: e => { e.stopPropagation(); nbPasswordMenu(nb); } }, icon('key', 14)),
            el('span', { class: 'count', title: T('Stampa / PDF del quaderno'), onclick: e => { e.stopPropagation(); ext.views?.printNotebook(nb.id); } }, icon('printer', 14)),
            el('span', { class: 'count', title: T('Rinomina'), onclick: e => { e.stopPropagation(); renameNb(nb); } }, icon('more', 14)),
            el('span', { class: 'count', title: T('Elimina'), onclick: e => { e.stopPropagation(); removeNb(nb); } }, icon('x', 14)))
        : el('span', { class: 'count' }, String(count)));
    list.append(btn);
    if (!closed) kids.forEach(k => addNode(k, depth + 1));
  };
  nbChildren(null).forEach(nb => addNode(nb, 0));

  // Tags: click = filter (same as searching tag:name)
  const tags = allTags();
  $('#tag-title').hidden = !tags.length;
  const curTag = activeTag();
  $('#tag-list').replaceChildren(...tags.map(t => el('button', {
    class: 'nav-item tag-item' + (curTag && fold(curTag) === fold(t.name) ? ' active' : ''),
    title: T("Note con il tag “{0}”", t.name),
    onclick: () => applySearch(curTag && fold(curTag) === fold(t.name) ? '' : tagQuery(t.name)),
  }, el('span', {}, icon('tag', 15), el('span', {}, t.name)), el('span', { class: 'count' }, String(t.count)))));

  // Saved searches
  const ss = savedSearches();
  $('#ss-title').hidden = !ss.length;
  const curSs = activeSearchId();
  $('#ss-list').replaceChildren(...ss.map(x => el('button', {
    class: 'nav-item' + (x.id === curSs ? ' active' : ''), title: x.query,
    onclick: () => applySearch(x.id === curSs ? '' : x.query),
  }, el('span', {}, icon('search', 15), el('span', {}, x.name)),
    x.id === curSs
      ? el('span', { class: 'count', title: T('Elimina la ricerca salvata'), onclick: e => { e.stopPropagation(); removeSavedSearch(x); } }, '✕')
      : null)));

  const remBtn = document.querySelector('[data-nb="__reminders"]');
  const pendingRem = all.filter(n => n.remindAt && !n.reminderDone);
  const overdue = pendingRem.filter(n => n.remindAt <= Date.now()).length;
  remBtn.classList.toggle('active', state.currentNb === '__reminders');
  remBtn.replaceChildren(withIcon('alarm', T('⏰ Promemoria')), pendingRem.length ? el('span', { class: 'count' + (overdue ? ' due' : '') }, String(pendingRem.length)) : '');
  const taskBtn = document.querySelector('[data-nb="__tasks"]');
  const tc = ext.tasks ? ext.tasks.counts() : { open: 0, overdue: 0 };
  taskBtn.classList.toggle('active', state.currentNb === '__tasks');
  taskBtn.replaceChildren(withIcon('list-todo', T('Attività')), tc.open ? el('span', { class: 'count' + (tc.overdue ? ' due' : ''), title: tc.overdue ? Tp(tc.overdue, '{0} scaduta', '{0} scadute') : '' }, String(tc.open)) : '');
  const trashBtn = document.querySelector('[data-nb="__trash"]');
  const tn = trashedNotes().length;
  trashBtn.classList.toggle('active', state.currentNb === '__trash');
  trashBtn.replaceChildren(withIcon('trash', T('🗑 Cestino')), tn ? el('span', { class: 'count' }, String(tn)) : '');
}

const tagQuery = name => 'tag:' + (/\s/.test(name) ? `"${name}"` : name);
/** Active tag if the search is exactly "tag:x". */
function activeTag() {
  const t = parseQuery(state.query);
  return t.length === 1 && t[0].field === 'tag' && !t[0].neg ? t[0].value : null;
}
const activeSearchId = () => savedSearches().find(x => x.query.trim() === state.query.trim() && state.query.trim())?.id || null;

const searchCtx = {
  text: n => {
    const t = noteTexts(n);
    if (t.folded == null) t.folded = fold(`${n.title || ''} ${t.text} ${t.ocr} ${(n.tags || []).join(' ')}`);
    return t.folded;
  },
  notebookName: id => nbPath(id),
  html: n => readableHtml(n),
};

function filteredNotes() {
  const terms = parseQuery(state.query);
  if (state.currentNb === '__trash') return trashedNotes().filter(n => queryMatches(n, terms, searchCtx));
  if (state.currentNb === '__reminders') {
    return notes().filter(n => n.remindAt && queryMatches(n, terms, searchCtx))
      .sort((a, b) => (a.reminderDone ? 1 : 0) - (b.reminderDone ? 1 : 0) || a.remindAt - b.remindAt);
  }
  const inNb = state.currentNb === '__all' ? null : nbSubtree(state.currentNb);
  return sortNotes(notes().filter(n =>
    (!inNb || inNb.has(n.notebookId)) && queryMatches(n, terms, searchCtx)))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)); // pinned at the top (the sort is stable)
}

/* ---------- sort order of the note list (saved in localStorage "sc.sort") ---------- */
const SORTS = {
  updated: { label: 'Modificate di recente', fn: (a, b) => b.updatedAt - a.updatedAt },
  'updated-asc': { label: 'Modificate meno di recente', fn: (a, b) => a.updatedAt - b.updatedAt },
  created: { label: 'Create di recente', fn: (a, b) => (b.createdAt || b.updatedAt) - (a.createdAt || a.updatedAt) },
  'created-asc': { label: 'Create meno di recente', fn: (a, b) => (a.createdAt || a.updatedAt) - (b.createdAt || b.updatedAt) },
  title: { label: 'Titolo A → Z', fn: (a, b) => noteName(a).localeCompare(noteName(b), locale, { sensitivity: 'base', numeric: true }) },
  'title-desc': { label: 'Titolo Z → A', fn: (a, b) => noteName(b).localeCompare(noteName(a), locale, { sensitivity: 'base', numeric: true }) },
};
const noteName = n => n.title || (n.protected ? '' : noteTexts(n).text.slice(0, 60)) || '\uffff';
function sortPref() { try { const v = localStorage.getItem('sc.sort'); return SORTS[v] ? v : 'updated'; } catch { return 'updated'; } }
function sortNotes(list) { return list.sort(SORTS[sortPref()].fn); }
function setSort(v) { try { localStorage.setItem('sc.sort', v); } catch { /* storage not available */ } renderList(); }

$('#btn-sort').addEventListener('click', e => {
  const r = e.currentTarget.getBoundingClientRect();
  const cur = sortPref();
  embeds.showMenu(r.left, r.bottom + 4, [{ title: T('Ordina per') },
    ...Object.entries(SORTS).map(([k, v]) => ({ label: (k === cur ? '✓ ' : '\u2003') + T(v.label), on: k === cur, fn: () => setSort(k) }))]);
});

/* ---------- multiple selection in the note list (Ctrl/⌘+click, Shift+click) ---------- */
state.sel = new Set();
let selAnchor = null;
function noteClick(e, id, items) {
  if (e.ctrlKey || e.metaKey) {
    if (!state.sel.size && state.currentId && state.currentId !== id && items.some(n => n.id === state.currentId)) state.sel.add(state.currentId);
    state.sel.has(id) ? state.sel.delete(id) : state.sel.add(id);
    selAnchor = id;
    renderList();
    return;
  }
  if (e.shiftKey) {
    const from = items.findIndex(n => n.id === (selAnchor || state.currentId));
    const to = items.findIndex(n => n.id === id);
    if (from >= 0 && to >= 0) {
      if (!e.ctrlKey) state.sel.clear();
      for (let i = Math.min(from, to); i <= Math.max(from, to); i++) state.sel.add(items[i].id);
      getSelection().removeAllRanges();
      renderList();
      return;
    }
  }
  if (state.sel.size) { state.sel.clear(); }
  selAnchor = id;
  openNote(id);
}
function clearSelection() { if (state.sel.size) { state.sel.clear(); renderList(); } }

function renderBulkBar(items) {
  const bar = $('#bulk-bar');
  // keep only the notes that are still visible
  const visible = new Set(items.map(n => n.id));
  for (const id of [...state.sel]) if (!visible.has(id)) state.sel.delete(id);
  bar.hidden = !state.sel.size;
  if (!state.sel.size) return;
  const ids = [...state.sel];
  const inTrash = state.currentNb === '__trash';
  const b = (ico, label, fn, cls = '') => el('button', { type: 'button', class: 'soft small ' + cls, title: label, onclick: fn }, icon(ico, 15), el('span', {}, label));
  bar.replaceChildren(
    el('span', { class: 'bulk-count' }, Tp(ids.length, '{0} selezionata', '{0} selezionate')),
    el('button', { type: 'button', class: 'linkish', onclick: () => { items.forEach(n => state.sel.add(n.id)); renderList(); } }, T('Tutte')),
    el('span', { class: 'bulk-sp' }),
    ...(inTrash ? [
      b('restore', T('Ripristina'), async () => { for (const id of ids) await restoreNote(id, false); state.sel.clear(); renderList(); }),
      b('trash', T('Elimina'), async () => {
        if (!confirm(Tp(ids.length, 'Eliminare definitivamente la nota selezionata?', 'Eliminare definitivamente le {0} note selezionate?'))) return;
        for (const id of ids) await purgeNote(id, false);
        state.sel.clear(); renderList();
      }, 'danger'),
    ] : [
      b('folder-input', T('Sposta'), e => bulkMoveMenu(e.currentTarget, ids)),
      b('tag', T('Tag'), () => bulkTag(ids)),
      b('pin', T('Fissa'), () => bulkPin(ids)),
      b('trash', T('Cestino'), () => bulkTrash(ids), 'danger'),
    ]),
    el('button', { type: 'button', class: 'icon mini', title: T('Annulla la selezione (Esc)'), onclick: clearSelection }, icon('x', 15)),
  );
}
function bulkMoveMenu(anchor, ids) {
  const r = anchor.getBoundingClientRect();
  embeds.showMenu(r.left, r.bottom + 4, [
    { title: T('Sposta in') },
    { label: T('— Nessun quaderno —'), fn: () => bulkMove(ids, null) },
    ...nbFlat().map(({ nb, depth }) => ({ label: '\u00a0\u00a0'.repeat(depth) + nb.name + (nb.protected ? ' 🔒' : ''), fn: () => bulkMove(ids, nb.id) })),
  ]);
}
async function bulkMove(ids, nbId) {
  let ok = 0;
  for (const id of ids) { try { await moveNote(id, nbId, { quiet: true, force: true }); ok++; } catch (ex) { toast(ex.message, 4500); break; } }
  state.sel.clear(); renderAll();
  if (ok) toast(Tp(ok, '{0} nota spostata in “{1}”', '{0} note spostate in “{1}”', nbId ? nbPath(nbId) : T('Nessun quaderno')));
}
function bulkTag(ids) {
  embeds.openDialog({
    title: T('Tag delle note selezionate'),
    help: T('Separa più tag con una virgola. Scegli se aggiungerli o toglierli.'),
    fields: [{ name: 'tags', label: T('Tag'), placeholder: allTags().slice(0, 3).map(t => t.name).join(', ') }],
    buttons: [
      { label: T('Togli'), cls: 'secondary danger', fn: async i => {
        const rm = new Set(i.tags.value.split(',').map(cleanTag).filter(Boolean).map(fold));
        for (const id of ids) await updateTags(id, tags => tags.filter(t => !rm.has(fold(t))));
      } },
      { label: T('Aggiungi'), cls: 'primary', fn: async i => {
        const add = i.tags.value.split(',').map(cleanTag).filter(Boolean);
        if (!add.length) throw new Error(T('Scrivi almeno un tag'));
        for (const id of ids) await updateTags(id, tags => [...tags, ...add]);
        toast(Tp(ids.length, 'Tag aggiornati su {0} nota', 'Tag aggiornati su {0} note'));
      } },
    ],
  });
}
async function bulkPin(ids) {
  const pin = ids.some(id => !state.items.get(id)?.pinned);
  if (state.currentId && ids.includes(state.currentId)) await flushSave();
  for (const id of ids) { const n = state.items.get(id); if (n && !!n.pinned !== pin) await saveItem({ ...n, pinned: pin }); }
  if (ids.includes(state.currentId)) $('#btn-pin').classList.toggle('on', pin);
  renderList();
}
async function bulkTrash(ids) {
  if (ids.includes(state.currentId)) await flushSave();
  const now = Date.now();
  for (const id of ids) { const n = state.items.get(id); if (n && !n.trashedAt) { forgetNoteKey(id); await saveItem({ ...n, trashedAt: now }); } }
  if (ids.includes(state.currentId)) closeEditor();
  state.sel.clear(); renderSidebar(); renderList();
  toast(Tp(ids.length, '{0} nota spostata nel cestino', '{0} note spostate nel cestino'), 6000,
    { label: T('Annulla'), fn: async () => { for (const id of ids) await restoreNote(id, false); } });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && state.sel.size && !document.querySelector('dialog[open]')) clearSelection();
});

/* ---------- sub-pages (OneNote): note.parentId = id of the parent note ----------
 * Without a search, children are listed right under their parent, indented, and can be collapsed.
 * A child whose parent is not in the list (other notebook, trash, filtered out) is shown at the top level. */
function collapsedNotes() { try { return new Set(JSON.parse(localStorage.getItem(vk('sc.collapsedNotes')) || '[]')); } catch { return new Set(); } }
function toggleNoteKids(id) {
  const c = collapsedNotes();
  c.has(id) ? c.delete(id) : c.add(id);
  try { localStorage.setItem(vk('sc.collapsedNotes'), JSON.stringify([...c])); } catch { /* storage not available */ }
  renderList();
}
function treeOrder(items) {
  const depth = new Map(), kids = new Map();
  if (state.query.trim() || state.currentNb === '__trash' || state.currentNb === '__reminders') return { items, depth, kids };
  const ids = new Set(items.map(n => n.id));
  const parentOf = n => (n && n.parentId && n.parentId !== n.id && ids.has(n.parentId) ? n.parentId : null);
  for (const n of items) { const p = parentOf(n); if (p) (kids.get(p) || kids.set(p, []).get(p)).push(n); }
  const collapsed = collapsedNotes();
  const out = [], seen = new Set();
  const walk = (n, d) => {
    if (seen.has(n.id) || d > 8) return;
    seen.add(n.id); out.push(n); depth.set(n.id, d);
    if (!collapsed.has(n.id)) for (const k of kids.get(n.id) || []) walk(k, d + 1);
  };
  for (const n of items) if (!parentOf(n)) walk(n, 0);
  // left over: under a collapsed parent (hidden on purpose) or in a parent loop (shown at the top level)
  const underCollapsed = n => { for (let p = parentOf(n), g = 0; p && g < 10; p = parentOf(state.items.get(p)), g++) if (collapsed.has(p)) return true; return false; };
  for (const n of items) if (!seen.has(n.id) && !underCollapsed(n)) walk(n, 0);
  return { items: out, depth, kids };
}

/** Lock state of the notes shown at the previous render (to animate the changes). */
let ringState = new Map();
function renderList() {
  const list = $('#note-list');
  $('#screen-app').classList.toggle('tasks-mode', state.currentNb === '__tasks');
  if (state.currentNb === '__tasks' && ext.tasks) {
    $('#trash-head').hidden = true; $('#bulk-bar').hidden = true; $('#btn-sort').hidden = true; $('#btn-save-search').hidden = true;
    ext.tasks.render(list);
    return;
  }
  const tree = treeOrder(filteredNotes());
  const items = tree.items;
  const inTrash = state.currentNb === '__trash';
  $('#trash-head').hidden = !inTrash;
  $('#btn-empty-trash').disabled = !trashedNotes().length;
  $('#btn-save-search').hidden = !state.query.trim() || inTrash;
  $('#btn-save-search').classList.toggle('on', !!activeSearchId());
  list.replaceChildren();
  renderBulkBar(items);
  $('#sort-label').textContent = T(SORTS[sortPref()].label);
  $('#btn-sort').hidden = state.currentNb === '__trash' || state.currentNb === '__reminders';
  $('#list-count').textContent = items.length ? Tp(items.length, '{0} nota', '{0} note') : '';
  if (!items.length) {
    list.append(el('div', { class: 'list-empty' },
      inTrash ? T('Il cestino è vuoto') : state.currentNb === '__reminders' ? T('Nessun promemoria. Aprine uno con ⏰ in una nota.')
        : state.query ? T('Nessun risultato') : T('Nessuna nota. Premi “＋ Nota”.')));
    return;
  }
  const terms = plainTerms(state.query).map(fold);
  refreshConflicts();
  const prevLock = ringState; ringState = new Map();
  for (const n of items) {
    const locked = !!(n.protected && !state.plainHtml.has(n.id));
    ringState.set(n.id, locked);
    const ring = statusRing(locked);
    ring.title = locked ? T('Nota bloccata') : n.protected ? T('Nota protetta, sbloccata') : T('Nota senza password');
    // animate only the notes whose state just changed: red shake when locked, green turn when unlocked
    if (prevLock.has(n.id) && prevLock.get(n.id) !== locked) requestAnimationFrame(() => pulse(ring, locked ? 'shake' : 'turn'));
    const { text, ocr } = noteTexts(n);
    const hasImg = /<img\s/i.test(n.html || '');
    let snippet = text.slice(0, 160) || (ocr ? ocr.slice(0, 150) : (hasImg ? '🖼' : '—'));
    if (n.protected && !state.plainHtml.has(n.id)) snippet = n.protected.nb ? T('🔒 Nel quaderno protetto') : T('🔑 Nota protetta');
    // untitled: use the beginning of the text (or of the text recognised in the image)
    const autoTitle = !n.title && !n.protected ? (text || ocr).slice(0, 60) : '';
    const q = terms[0];
    if (q && !fold(n.title).includes(q) && !fold(text).includes(q)) {
      // found only in the text of an image: show the context of the match
      const i = fold(ocr).indexOf(q);
      if (i >= 0) snippet = T('🔤 nell\'immagine: …') + ocr.slice(Math.max(0, i - 30), i + q.length + 50) + '…';
    }
    const meta = [];
    if (inTrash) {
      const left = Math.max(0, Math.ceil((n.trashedAt + TRASH_DAYS * 86_400_000 - Date.now()) / 86_400_000));
      meta.push(T("eliminata {0} · ancora {1} g", fmtDate(n.trashedAt), left));
    } else {
      if (n.notebookId && state.items.get(n.notebookId) && state.currentNb === '__all') meta.push(el('span', { class: 'nbm' }, nbDot(n.notebookId), state.items.get(n.notebookId).name), '·');
      meta.push(fmtDate(n.updatedAt));
      if (n.remindAt) {
        const due = n.remindAt <= Date.now() && !n.reminderDone;
        meta.push(el('span', { class: 'rem' + (n.reminderDone ? ' done' : due ? ' due' : ''), title: n.remindRepeat ? T('Promemoria ricorrente') : T('Promemoria') },
          fmtDate(n.remindAt) + (n.remindRepeat ? ' ↻' : '')));
      }
      if (hasConflict(n)) meta.push(el('span', { class: 'conf-mini', title: T('Conflitto di sincronizzazione da risolvere') }, noEmoji(T('⚠ conflitto'))));
      const c = checklistStats(readableHtml(n));
      if (c.total) meta.push(el('span', { class: 'todo' + (c.open ? '' : ' done'), title: T('Voci spuntate') }, `${c.total - c.open}/${c.total}`));
      for (const t of (n.tags || []).slice(0, 3)) meta.push(el('span', { class: 'tag-mini' }, '#' + t));
    }
    const metaEl = el('div', { class: 'd' });
    meta.forEach((m, i) => { if (i) metaEl.append(' '); metaEl.append(m); });
    const depth = tree.depth.get(n.id) || 0;
    const nKids = (tree.kids.get(n.id) || []).length || allNotes().filter(c => c.parentId === n.id && !c.trashedAt).length;
    const subTog = nKids && !inTrash && !state.query.trim() ? el('button', {
      type: 'button', class: 'sub-tog', title: collapsedNotes().has(n.id) ? Tp(nKids, 'Mostra {0} sotto-pagina', 'Mostra {0} sotto-pagine') : T('Nascondi le sotto-pagine'),
      onclick: e => { e.stopPropagation(); toggleNoteKids(n.id); },
    }, icon(collapsedNotes().has(n.id) ? 'chevron-right' : 'chevron-down', 13), collapsedNotes().has(n.id) ? el('span', {}, String(nKids)) : '') : null;
    const item = el('div', { class: 'note-item' + (depth ? ' sub' : '') + (n.id === state.currentId ? ' active' : '') + (n.pinned && !inTrash ? ' pinned' : '') + (hasConflict(n) ? ' conflict' : '') + (state.sel.has(n.id) ? ' selected' : ''),
      'data-id': n.id, draggable: inTrash ? 'false' : 'true', onclick: e => noteClick(e, n.id, items) },
      el('button', {
        class: 'del', title: inTrash ? T('Elimina definitivamente') : T('Sposta nel cestino'),
        onclick: e => { e.stopPropagation(); inTrash ? purgeNote(n.id) : deleteNote(n.id); },
      }, icon(inTrash ? 'x' : 'trash', 15)),
      el('div', { class: 't' + (autoTitle ? ' auto' : '') }, n.pinned && !inTrash ? icon('pin', 13) : '', el('span', {}, n.title || autoTitle || T('Senza titolo'))),
      el('div', { class: 's' }, snippet),
      metaEl, ring);
    if (depth) item.style.marginLeft = `${Math.min(depth, 6) * 18}px`;
    if (subTog) item.prepend(subTog);
    list.append(item);
  }
}

function renderNbSelect() {
  const sel = $('#note-nb');
  sel.replaceChildren(el('option', { value: '' }, T('— Nessun quaderno —')),
    ...nbFlat().map(({ nb, depth }) => el('option', { value: nb.id }, '\u00a0\u00a0'.repeat(depth) + nb.name + (nb.protected ? ' 🔒' : ''))));
  const cur = state.items.get(state.currentId);
  sel.value = cur?.notebookId || '';
  updateNbDot();
}
function updateNbDot() {
  const id = $('#note-nb').value;
  $('#note-nb-dot').style.setProperty('--nb', id ? nbColor(id) : 'var(--line-2)');
}
/** Colour picker for a notebook. */
function nbColorMenu(nb, anchor) {
  const r = anchor.getBoundingClientRect();
  const box = el('div', { class: 'color-swatches' }, ...NB_COLORS.map(c => {
    const b = el('button', { type: 'button', class: nbBase(nb) === c ? 'on' : '', title: c, 'aria-label': c,
      onclick: async () => { pop.remove(); await saveItem({ ...state.items.get(nb.id), color: c }); renderAll(); } });
    b.style.setProperty('--nb', document.documentElement.dataset.theme === 'dark' ? NB_COLORS_DARK[c] : c);
    return b;
  }));
  const pop = el('div', { class: 'ctx-menu' }, el('div', { class: 'ctx-title' }, T('Colore del quaderno')), box);
  pop.style.minWidth = '0';
  document.body.append(pop);
  pop.style.left = `${Math.min(r.left, innerWidth - pop.offsetWidth - 8)}px`;
  pop.style.top = `${r.bottom + 6}px`;
  const close = e => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', close, true); } };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
}

/* ---------- notebooks ---------- */
function selectNb(id) {
  state.currentNb = id;
  $('#screen-app').classList.remove('show-side');
  renderSidebar(); renderList();
}
document.querySelector('[data-nb="__all"]').addEventListener('click', () => {
  if (activeTag() || activeSearchId()) applySearch('');
  selectNb('__all');
});
document.querySelector('[data-nb="__trash"]').addEventListener('click', () => selectNb('__trash'));
document.querySelector('[data-nb="__tasks"]').addEventListener('click', () => selectNb('__tasks'));

/* ---------- notebook tree ---------- */
const nbChildren = pid => notebooks().filter(nb => (nb.parentId && state.items.has(nb.parentId) ? nb.parentId : null) === pid);
/** The notebook and all its sub-notebooks. */
function nbSubtree(id) {
  const out = new Set([id]);
  const walk = p => nbChildren(p).forEach(c => { if (!out.has(c.id)) { out.add(c.id); walk(c.id); } });
  walk(id);
  return out;
}
function nbPath(id) {
  const parts = [];
  for (let nb = state.items.get(id), guard = 0; nb && guard < 30; nb = state.items.get(nb.parentId), guard++) parts.unshift(nb.name);
  return parts.join(' / ');
}
function nbFlat() {
  const out = [];
  const walk = (pid, depth) => nbChildren(pid).forEach(nb => { out.push({ nb, depth }); walk(nb.id, depth + 1); });
  walk(null, 0);
  return out;
}
function collapsedNbs() { try { return new Set(JSON.parse(localStorage.getItem(vk('sc.collapsed')) || '[]')); } catch { return new Set(); } }
function toggleNb(id) {
  const c = collapsedNbs();
  c.has(id) ? c.delete(id) : c.add(id);
  localStorage.setItem(vk('sc.collapsed'), JSON.stringify([...c]));
  renderSidebar();
}

async function addNb(parentId = null) {
  const parent = parentId ? state.items.get(parentId) : null;
  const name = prompt(parent ? T("Nuovo sottoquaderno di \"{0}\":", parent.name) : T('Nome del nuovo quaderno:'));
  if (!name?.trim()) return;
  const used = new Set(notebooks().map(nbBase));
  const color = NB_COLORS.find(c => !used.has(c)) || NB_COLORS[notebooks().length % NB_COLORS.length];
  const nb = await saveItem({ id: C.randomId(), type: 'notebook', name: name.trim(), parentId: parentId || null, color });
  if (parentId) { const c = collapsedNbs(); c.delete(parentId); localStorage.setItem(vk('sc.collapsed'), JSON.stringify([...c])); }
  state.currentNb = nb.id;
  renderAll();
}
$('#btn-add-nb').addEventListener('click', () => addNb(null));
async function renameNb(nb) {
  const name = prompt(T('Nuovo nome:'), nb.name);
  if (!name?.trim() || name.trim() === nb.name) return;
  await saveItem({ ...nb, name: name.trim() });
  renderAll();
}
async function removeNb(nb) {
  if (nb.spaceRoot) { await ext.spaces?.leave(nb.spaceRoot); return; }
  const inside = allNotes().filter(n => n.notebookId === nb.id);
  const kids = nbChildren(nb.id);
  const parent = nb.parentId && state.items.get(nb.parentId) ? nb.parentId : null;
  if (nb.protected && !state.nbKeys.has(nb.id) && inside.some(n => n.protected?.nb === nb.id)) {
    toast(T('Sblocca prima il quaderno protetto (apri una sua nota)'), 4500); return;
  }
  const dest = parent ? `"${state.items.get(parent).name}"` : T('"Tutte le note"');
  if (!confirm(T("Eliminare il quaderno \"{0}\"?", nb.name) +
    (inside.length ? T("\nLe sue {0} note passano in {1}.", inside.length, dest) : '') +
    (kids.length ? T("\nI suoi {0} sottoquaderni passano in {1}.", kids.length, dest) : ''))) return;
  for (const k of kids) { await saveItem({ ...k, parentId: parent }); await ext.spaces?.relocateTree(k.id); }
  for (const n of inside) await moveNote(n.id, parent, { quiet: true, force: true });
  await deleteItem(nb.id);
  state.nbKeys.delete(nb.id);
  state.currentNb = parent || '__all';
  renderAll();
}

/** Move a note to another notebook, encrypting/decrypting if the notebook protection changes. */
async function moveNote(id, nbId, { quiet = false, force = false } = {}) {
  if (id === state.currentId) await flushSave();
  const n = state.items.get(id);
  if (!n || (n.notebookId || null) === (nbId || null)) return;
  if (!isOpenable(n) && n.protected?.nb) { toast(T('Sblocca prima il quaderno protetto della nota'), 4000); return; }
  try {
    const html = await plainOf(n);
    const fields = html == null ? {} : await contentFields(n, html, nbId);
    const saved = await saveItem({ ...n, notebookId: nbId || null, ...fields });
    if ((n._space || null) !== (saved._space || null)) await ext.spaces.relocateExtras(id, n._space || null, saved._space || null);
    if (saved.protected && html != null) state.plainHtml.set(id, html); else if (!saved.protected) state.plainHtml.delete(id);
    if (id === state.currentId) { renderNbSelect(); $('#btn-notekey').classList.toggle('on', !!saved.protected); }
    if (!quiet) toast(T("Nota spostata in “{0}”", nbId ? nbPath(nbId) : T('Nessun quaderno')));
  } catch (ex) { if (!force) toast(ex.message, 4500); else throw ex; }
  renderSidebar(); renderList();
}

/* drag and drop: notes from the list onto notebooks, notebooks into other notebooks or to the top ("All notes") */
document.addEventListener('dragstart', e => {
  const noteEl = e.target.closest?.('.note-item[data-id]');
  const nbEl = e.target.closest?.('.nb-item[data-nb-id]');
  if (noteEl) {
    // dragging one of the selected notes moves the whole selection
    const ids = state.sel.has(noteEl.dataset.id) ? [...state.sel] : [noteEl.dataset.id];
    e.dataTransfer.setData('text/x-sc-note', ids.join(','));
    if (ids.length > 1) {
      const ghost = el('div', { class: 'drag-ghost' }, Tp(ids.length, '{0} nota', '{0} note'));
      document.body.append(ghost);
      e.dataTransfer.setDragImage(ghost, 10, 10);
      setTimeout(() => ghost.remove(), 0);
    }
  }
  else if (nbEl) e.dataTransfer.setData('text/x-sc-nb', nbEl.dataset.nbId);
  else return;
  e.dataTransfer.effectAllowed = 'move';
});
const dropTarget = e => e.target.closest?.('.nb-item[data-nb-id], [data-nb="__all"]');
document.addEventListener('dragover', e => {
  const t = dropTarget(e);
  const types = e.dataTransfer?.types || [];
  if (!t || !(types.includes('text/x-sc-note') || types.includes('text/x-sc-nb'))) return;
  e.preventDefault();
  document.querySelectorAll('.drop-hi').forEach(x => x !== t && x.classList.remove('drop-hi'));
  t.classList.add('drop-hi');
});
document.addEventListener('dragleave', e => { const t = dropTarget(e); if (t && !t.contains(e.relatedTarget)) t.classList.remove('drop-hi'); });
document.addEventListener('drop', async e => {
  const t = dropTarget(e);
  document.querySelectorAll('.drop-hi').forEach(x => x.classList.remove('drop-hi'));
  if (!t) return;
  const noteId = e.dataTransfer.getData('text/x-sc-note');
  const nbId = e.dataTransfer.getData('text/x-sc-nb');
  if (!noteId && !nbId) return;
  e.preventDefault();
  const target = t.dataset.nbId || null;
  if (noteId.includes(',')) await bulkMove(noteId.split(','), target);
  else if (noteId) await moveNote(noteId, target);
  else if (nbId && nbId !== target) {
    if (target && nbSubtree(nbId).has(target)) { toast(T('Non puoi spostare un quaderno dentro un suo sottoquaderno')); return; }
    const nb = state.items.get(nbId);
    await saveItem({ ...nb, parentId: target });
    await ext.spaces?.relocateTree(nbId);
    toast(target ? T("“{0}” spostato in “{1}”", nb.name, nbPath(target)) : T("“{0}” spostato al primo livello", nb.name));
    renderAll();
  }
});

/* ---------- notes ---------- */
async function openNote(id) {
  setEditorBusy(true);
  try { await openNoteInner(id); } finally { setEditorBusy(false); }
}
async function openNoteInner(id) {
  for (const f of ext.beforeOpen || []) await f();
  await flushSave();
  const prev = state.currentId;
  if (prev && prev !== id) forgetNoteKey(prev); // a protected note locks again when you leave it
  const n = state.items.get(id);
  if (!n) return;
  state.currentId = id;
  pushRecent(id);
  $('#editor-empty').hidden = true;
  $('#editor-wrap').hidden = false;
  $('#note-title').value = n.title || '';
  blocks.clear();
  blocks.resetUndo();
  noteLinks.close();
  renderNbSelect();
  renderTags(n);
  $('#btn-pin').classList.toggle('on', !!n.pinned);
  $('#btn-pin').title = n.pinned ? T('Fissata in cima: clic per togliere') : T('Fissa in cima all\'elenco');
  setTrashMode(n);
  $('#btn-remind').classList.toggle('on', !!n.remindAt && !n.reminderDone);
  $('#screen-app').classList.add('show-editor');

  const locked = !isOpenable(n);
  const nbProt = n.protected?.nb ? state.items.get(n.protected.nb) : null;
  showLockedView(locked, nbProt);
  if (n.trashedAt) $('#note-title').readOnly = true;
  $('#btn-notekey').classList.toggle('on', !!n.protected);
  $('#btn-notekey').title = nbProt ? T("Protetta dalla password del quaderno “{0}”", nbProt.name)
    : n.protected ? T('Nota protetta da password') : T('Proteggi questa nota con una password propria');
  renderNoteBanners(n);
  if (locked) {
    $('#editor').innerHTML = '';
    $('#editor-foot').textContent = nbProt ? T("🔒 Nel quaderno protetto “{0}”", nbProt.name) : T('🔑 Nota protetta da password');
    $('#backlinks').hidden = true;
    renderList();
    setTimeout(() => $('#note-unlock-pass').focus(), 0);
    return;
  }
  let html;
  try { html = await plainOf(n); }
  catch {
    // e.g. password changed from another device: it must be entered again
    if (n.protected?.nb) state.nbKeys.delete(n.protected.nb); else forgetNoteKey(id);
    state.plainHtml.delete(id);
    return openNote(id);
  }
  if (state.currentId !== id) return;
  $('#editor').innerHTML = sanitize(html) || '<p><br></p>';
  await showAttImages();
  if (state.currentId !== id) return;
  blocks.normalize();
  embeds.render();                   // formulas, diagrams, highlighted code, PDFs
  vault.render();                    // 2FA codes
  for (const f of ext.onNoteRender || []) f(); // audio notes…
  linkify(editor, { force: true }); // addresses in notes written before this feature
  noteLinks.refresh();               // updated titles and links to deleted notes
  renderBacklinks(n);
  // images not indexed yet (old or imported notes): background OCR
  const missing = [...editor.querySelectorAll('img:not([data-ocr])')];
  if (missing.length) indexImages(id, missing);
  $('#editor-foot').textContent = T("Modificata {0} · cifrata AES-256-GCM", fmtDate(n.updatedAt)) + (n.protected ? T(' · 🔑 doppia cifratura') : '');
  renderList();
  features.noteOpened();
}

/** Note in the trash: read-only, with the Restore / Delete permanently buttons. */
function setTrashMode(n) {
  const t = !!n.trashedAt;
  $('#trash-bar').hidden = !t;
  if (t) {
    const left = Math.max(0, Math.ceil((n.trashedAt + TRASH_DAYS * 86_400_000 - Date.now()) / 86_400_000));
    $('#trash-info').textContent = noEmoji(Tp(left, '🗑 Nel cestino dal {1}: verrà cancellata tra {0} giorno.', '🗑 Nel cestino dal {1}: verrà cancellata tra {0} giorni.', fmtDate(n.trashedAt)));
  }
  editor.contentEditable = t ? 'false' : 'true';
  $('#toolbar').classList.toggle('disabled', t);
  $('#tag-bar').classList.toggle('disabled', t);
  $('#tag-input').disabled = t;
  for (const id of ['#note-nb', '#btn-pin', '#btn-notekey', '#btn-delete', '#btn-remind', '#btn-history']) $(id).disabled = t;
}

/** "Linked from": the notes that contain a link to this one, plus the notes that mention its title
 * without a link (Joplin/Obsidian "unlinked mentions"), with a button to turn the mention into a link. */
function renderBacklinks(n) {
  const box = $('#backlinks');
  const needle = `href="#note:${n.id}"`;
  const others = notes().filter(o => o.id !== n.id);
  const from = others.filter(o => readableHtml(o).includes(needle));
  const title = (n.title || '').trim();
  const fromIds = new Set(from.map(o => o.id));
  const ft = title.length >= 4 ? fold(title) : '';
  const mentions = ft ? others.filter(o => !fromIds.has(o.id) && !o.protected && fold(noteTexts(o).text).includes(ft)).slice(0, 12) : [];
  box.hidden = !from.length && !mentions.length;
  const name = o => o.title || noteTexts(o).text.slice(0, 40) || T('Senza titolo');
  const kids = [];
  if (from.length) kids.push(el('div', { class: 'bl-row' }, T('↩ Collegata da: '), ...from.map(o => el('button', {
    class: 'bl-chip', title: T('Apri la nota'), onclick: () => openNote(o.id),
  }, name(o)))));
  if (mentions.length) kids.push(el('div', { class: 'bl-row mentions' }, T('💬 Citata senza collegamento in: '), ...mentions.map(o => el('span', { class: 'bl-chip mention' },
    el('button', { type: 'button', class: 'linkish', title: T('Apri la nota'), onclick: () => openNote(o.id) }, name(o)),
    el('button', { type: 'button', class: 'bl-link', title: T('Trasforma la citazione in un collegamento a questa nota'), onclick: () => linkMention(o.id, n) }, icon('link', 13))))));
  box.replaceChildren(...kids);
}
/** In note `srcId`, turn the first plain-text occurrence of the title of `target` into a note link. */
async function linkMention(srcId, target) {
  const src = state.items.get(srcId);
  if (!src || src.protected) return;
  const doc = new DOMParser().parseFromString(src.html || '', 'text/html');
  const ft = fold(target.title);
  const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, { acceptNode: x => (x.parentElement.closest('a, pre, code, [data-ocr], .secret, .math, .math-block') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  while (w.nextNode()) {
    const node = w.currentNode;
    // fold() keeps the length of plain letters; accented letters may shift: look for an exact case-insensitive match first
    let i = node.data.toLowerCase().indexOf(target.title.toLowerCase());
    if (i < 0) { const f = fold(node.data); i = f.length === node.data.length ? f.indexOf(ft) : -1; }
    if (i < 0) continue;
    const r = doc.createRange();
    r.setStart(node, i); r.setEnd(node, i + target.title.length);
    const a = doc.createElement('a');
    a.className = 'note-link'; a.setAttribute('href', '#note:' + target.id);
    r.surroundContents(a);
    await setNoteHtml(srcId, doc.body.innerHTML);
    toast(T('Collegamento creato in “{0}”', src.title || T('Senza titolo')));
    renderBacklinks(target);
    return;
  }
  toast(T('Citazione non trovata nel testo (forse dentro un elemento speciale)'), 4000);
}

function showLockedView(locked, nb = null) {
  $('#note-locked').hidden = !locked;
  $('#note-locked h3').textContent = nb ? T("Quaderno protetto: {0}", nb.name) : T('Nota protetta');
  $('#note-locked p.muted').textContent = nb
    ? T('Le note di questo quaderno hanno una password in più. Sbloccandolo, restano aperte tutte fino al blocco dell\'archivio.')
    : T('Questa nota ha una password propria, in aggiunta a quella dell\'archivio.');
  $('#note-unlock-pass').placeholder = nb ? T('Password del quaderno') : T('Password della nota');
  $('#toolbar').hidden = locked;
  $('#editor-area').hidden = locked;
  $('#note-title').readOnly = locked;
  $('#note-nb').disabled = locked;
  $('#note-unlock-pass').value = '';
  $('#note-unlock-err').textContent = '';
}

/** AAD of the inner block: bound to the original id (still valid for "(conflict)" copies). */
const innerAad = n => n.protected.aad || 'note:' + n.id;

function forgetNoteKey(id) {
  const n = state.items.get(id);
  if (n?.protected?.nb) return; // notes in protected notebooks stay open while the notebook is unlocked
  state.noteKeys.delete(id);
  state.plainHtml.delete(id);
}

function closeEditor() {
  if (ext.views?.mdActive()) ext.views.leaveMarkdown(true); // applied to the note in the background
  state.currentId = null;
  noteLinks.close();
  $('#editor-wrap').hidden = true;
  $('#editor-empty').hidden = false;
  $('#screen-app').classList.remove('show-editor');
  features.noteClosed();
}

/** Create a note (blank or from a template). open=false: create it without opening it (e.g. from [[…]] links). */
async function createNote({ title = '', html = '', tags = [], notebookId, open = true, extra = {} } = {}) {
  // until the new note is open, no typing into the previous note
  if (open) setEditorBusy(true);
  try { return await createNoteInner({ title, html, tags, notebookId, open, extra }); }
  finally { if (open) setEditorBusy(false); }
}
/** Recently opened notes (ids only, for the command palette and the home page). */
function recentIds() { try { return JSON.parse(localStorage.getItem(vk('sc.recent')) || '[]').filter(id => state.items.get(id)?.type === 'note' && !state.items.get(id).trashedAt); } catch { return []; } }
function pushRecent(id) {
  try { localStorage.setItem(vk('sc.recent'), JSON.stringify([id, ...recentIds().filter(x => x !== id)].slice(0, 20))); } catch { /* storage not available */ }
}
/** Replace the content of a note that is NOT open in the editor (honours its protection). */
async function setNoteHtml(id, html) {
  const n = state.items.get(id);
  if (!n) return null;
  if (n.protected && !isOpenable(n)) throw new Error(T('Nota protetta: sbloccala prima'));
  const fields = await contentFields(n, html, n.notebookId || null);
  await maybeRevision(n);
  const saved = await saveItem({ ...n, ...fields });
  if (saved.protected) state.plainHtml.set(id, html);
  return saved;
}
/** Block title and editor while switching note (what you type would end up in the wrong note). */
let busyDepth = 0;
function setEditorBusy(on) {
  busyDepth = Math.max(0, busyDepth + (on ? 1 : -1));
  const busy = busyDepth > 0;
  $('#editor-wrap').classList.toggle('busy', busy);
  if (busy) { $('#note-title').readOnly = true; editor.contentEditable = 'false'; return; }
  const n = state.items.get(state.currentId);
  $('#note-title').readOnly = !n || !isOpenable(n) || !!n.trashedAt;
  editor.contentEditable = n && !n.trashedAt ? 'true' : 'false';
}
async function createNoteInner({ title, html, tags, notebookId, open, extra = {} }) {
  await flushSave();
  const nbId = notebookId !== undefined ? notebookId
    : (!state.currentNb.startsWith('__') ? state.currentNb : (notebooks().find(nb => !nb.protected)?.id || null));
  const id = C.randomId();
  let fields;
  try { fields = await contentFields({ id }, html, nbId); }
  catch (ex) { toast(ex.message, 4500); return null; }
  const n = await saveItem({ ...extra, id, type: 'note', title, tags: [...tags], notebookId: nbId, createdAt: Date.now(), ...fields });
  if (n.protected) state.plainHtml.set(id, html);
  if (!open) { renderSidebar(); renderList(); return n; }
  if (state.currentNb === '__trash' || state.currentNb === '__reminders') state.currentNb = '__all';
  state.query = ''; $('#search').value = '';
  renderSidebar();
  await openNote(n.id);
  return n;
}

async function newNote() {
  await createNote();
  $('#note-title').focus();
}
$('#btn-new-note').addEventListener('click', newNote);

/** Quick note (global shortcut or Ctrl+Alt+N): if the vault is locked, it opens after unlocking. */
async function quickNote() {
  if (!state.key) {
    state.pendingQuick = true;
    if (!$('#screen-lock').hidden) $('#unlock-pass').focus();
    toast(T('Sblocca l\'archivio: la nota rapida si apre subito dopo'), 4000);
    return;
  }
  [...document.querySelectorAll('dialog[open]')].forEach(d => d.close());
  await createNote();
  editor.focus();
}
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'n' || e.code === 'KeyN')) { e.preventDefault(); quickNote(); }
});

/** Move the note to the trash (it can be restored for 30 days, from your other devices too). */
async function deleteNote(id) {
  const n = state.items.get(id);
  if (!n || n.trashedAt) return;
  if (id === state.currentId) await flushSave();
  const cur = state.items.get(id);
  forgetNoteKey(id);
  await saveItem({ ...cur, trashedAt: Date.now() });
  if (id === state.currentId) closeEditor();
  renderSidebar(); renderList();
  toast(T('Nota spostata nel cestino'), 6000, { label: T('Annulla'), fn: () => restoreNote(id, false) });
}

async function restoreNote(id, open = true) {
  const n = state.items.get(id);
  if (!n?.trashedAt) return;
  const { trashedAt: _t, ...rest } = n;
  if (rest.notebookId && !state.items.has(rest.notebookId)) rest.notebookId = null; // notebook deleted in the meantime
  await saveItem(rest);
  if (state.currentNb === '__trash' && open) state.currentNb = rest.notebookId || '__all';
  renderSidebar(); renderList();
  if (open || id === state.currentId) await openNote(id);
  toast(T('Nota ripristinata'));
}

/** Permanent deletion (propagates to the other devices). */
async function purgeNote(id, ask = true) {
  const n = state.items.get(id);
  if (!n) return;
  const name = n.title || noteTexts(n).text.slice(0, 40) || T('Senza titolo');
  if (ask && !confirm(T("Eliminare definitivamente la nota \"{0}\"?\nNon si potrà più recuperare, nemmeno dagli altri dispositivi.", name))) return;
  if (id === state.currentId) { clearTimeout(state.saveTimer); state.saveTimer = null; closeEditor(); }
  await deleteItem(id);
  await deleteNoteExtras(id);
  for (const c of conflictCopies(id)) await deleteItem(c.id);
  forgetNoteKey(id);
  renderSidebar(); renderList();
}

/** On unlock: erase the notes that have been in the trash for more than 30 days. */
async function purgeOldTrash() {
  const limit = Date.now() - TRASH_DAYS * 86_400_000;
  for (const n of trashedNotes()) if (n.trashedAt < limit) { await deleteItem(n.id); await deleteNoteExtras(n.id); }
}

$('#btn-restore-note').addEventListener('click', () => state.currentId && restoreNote(state.currentId));
$('#btn-purge-note').addEventListener('click', () => state.currentId && purgeNote(state.currentId));
$('#btn-empty-trash').addEventListener('click', async () => {
  const list = trashedNotes();
  if (!list.length || !confirm(Tp(list.length, 'Eliminare definitivamente la nota nel cestino?', 'Eliminare definitivamente le {0} note nel cestino?'))) return;
  for (const n of list) await purgeNote(n.id, false);
  toast(T('Cestino svuotato'));
});

/* ---------- pinned notes ---------- */
$('#btn-pin').addEventListener('click', async () => {
  const id = state.currentId;
  if (!id) return;
  await flushSave();
  const n = state.items.get(id);
  const saved = await saveItem({ ...n, pinned: !n.pinned });
  $('#btn-pin').classList.toggle('on', !!saved.pinned);
  renderList();
  toast(saved.pinned ? T('📌 Fissata in cima all\'elenco') : T('Non più fissata'));
});

/* ---------- tags ---------- */
const cleanTag = t => t.replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 40);

function renderTags(n) {
  $('#tag-chips').replaceChildren(...(n.tags || []).map(t => el('span', { class: 'tag-chip' },
    el('span', { class: 'tag-name', title: T("Mostra le note con il tag “{0}”", t), onclick: () => applySearch(tagQuery(t)) }, '#' + t),
    n.trashedAt ? null : el('button', { class: 'tag-x', title: T('Togli il tag'), onclick: () => updateTags(n.id, tags => tags.filter(x => x !== t)) }, '×'))));
  $('#tag-datalist').replaceChildren(...allTags().filter(t => !(n.tags || []).some(x => fold(x) === fold(t.name)))
    .map(t => el('option', { value: t.name })));
}

/** Change the tags of a note. fn receives the current tags; changes are queued (no overlaps). */
let tagQueue = Promise.resolve();
function updateTags(id, fn) {
  tagQueue = tagQueue.then(async () => {
    if (id === state.currentId) await flushSave();
    const n = state.items.get(id);
    if (!n) return;
    const seen = new Set();
    const clean = fn(n.tags || []).map(cleanTag).filter(t => t && !seen.has(fold(t)) && seen.add(fold(t)));
    if (clean.join('\n') === (n.tags || []).join('\n')) return;
    const saved = await saveItem({ ...n, tags: clean });
    if (id === state.currentId) renderTags(saved);
    renderSidebar(); renderList();
  }).catch(ex => toast(ex.message));
  return tagQueue;
}

function addTagsFromInput() {
  const inp = $('#tag-input');
  const parts = inp.value.split(',').map(cleanTag).filter(Boolean);
  inp.value = '';
  if (state.currentId && parts.length) updateTags(state.currentId, tags => [...tags, ...parts]);
}
$('#tag-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTagsFromInput(); }
  else if (e.key === 'Backspace' && !e.target.value) {
    if (state.currentId) updateTags(state.currentId, tags => tags.slice(0, -1));
  }
});
$('#tag-input').addEventListener('change', addTagsFromInput); // picked from the suggestion list
$('#tag-input').addEventListener('blur', addTagsFromInput);

$('#btn-delete').addEventListener('click', () => state.currentId && deleteNote(state.currentId));
$('#btn-delete').title = T('Sposta nel cestino');
$('#btn-history').addEventListener('click', () => openHistory());

$('#btn-back').addEventListener('click', async () => { await flushSave(); closeEditor(); renderList(); });
$('#btn-menu').addEventListener('click', () => $('#screen-app').classList.toggle('show-side'));

/* ---------- advanced search and saved searches ---------- */
function applySearch(q) {
  state.query = q;
  $('#search').value = q;
  if (q && state.currentNb === '__trash') state.currentNb = '__all';
  $('#screen-app').classList.remove('show-side');
  renderSidebar(); renderList();
}
let searchTimer;
$('#search').addEventListener('input', e => {
  state.query = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { renderList(); renderSidebar(); }, 120);
});
$('#btn-save-search').addEventListener('click', async () => {
  const q = state.query.trim();
  if (!q) return;
  const existing = savedSearches().find(x => x.query.trim() === q);
  if (existing) { removeSavedSearch(existing); return; }
  const name = prompt(T('Nome della ricerca salvata:'), q.length > 30 ? q.slice(0, 30) + '…' : q);
  if (!name?.trim()) return;
  await saveItem({ id: C.randomId(), type: 'search', name: name.trim(), query: q });
  renderSidebar(); renderList();
  toast(T('🔎 Ricerca salvata nella barra laterale'));
});
async function removeSavedSearch(x) {
  if (!confirm(T("Eliminare la ricerca salvata \"{0}\"?", x.name))) return;
  await deleteItem(x.id);
  renderSidebar(); renderList();
}
$('#search-help').append(
  el('div', { class: 'sh-title' }, T('Come cercare (i filtri si combinano)')),
  ...SEARCH_HELP.map(([k, v]) => el('div', { class: 'sh-row', title: T('Clic: aggiungi alla ricerca'), onclick: () => {
    const first = k.split(/\s{2,}/)[0].replace(/\s*\(.*\)$/, '');
    applySearch((state.query.trim() + ' ' + first).trim());
    $('#search').focus();
  } }, el('code', {}, k), el('span', {}, v))));
$('#btn-search-help').addEventListener('click', () => { $('#search-help').hidden = !$('#search-help').hidden; });

/* ---------- templates ---------- */
const newMenu = el('div', { class: 'ctx-menu' });
newMenu.hidden = true;
document.body.append(newMenu);
function closeMenus() { newMenu.hidden = true; }
function menuItem(label, fn, extra = null, cls = '') {
  const b = el('button', { type: 'button', class: 'ctx-item ' + cls, onclick: () => { closeMenus(); fn(); } }, label);
  if (extra) b.append(extra);
  return b;
}
async function newFromTemplate(t) {
  await createNote({ title: fillTemplate(t.title), html: fillTemplate(t.html), tags: t.tags || [] });
  // cursor at the first spot to fill in
  const target = !$('#note-title').value || /[:\s]$/.test($('#note-title').value) ? $('#note-title') : editor;
  target.focus();
}
function openNewMenu() {
  newMenu.replaceChildren(
    menuItem(T('📝  Nota vuota'), newNote),
    el('div', { class: 'ctx-sep' }),
    el('div', { class: 'ctx-title' }, T('Modelli')),
    ...BUILTIN_TEMPLATES.map(t => menuItem('   ' + t.name, () => newFromTemplate(t))),
    ...(templates().length ? [el('div', { class: 'ctx-sep' }), el('div', { class: 'ctx-title' }, T('I miei modelli'))] : []),
    ...templates().map(t => menuItem('   ⭐ ' + t.name, () => newFromTemplate(t),
      el('span', { class: 'ctx-x', title: T('Elimina il modello'), onclick: async e => {
        e.stopPropagation(); closeMenus();
        if (confirm(T("Eliminare il modello \"{0}\"?", t.name))) { await deleteItem(t.id); toast(T('Modello eliminato')); }
      } }, '✕'))),
    el('div', { class: 'ctx-sep' }),
    menuItem(T('💾  Salva la nota aperta come modello…'), saveAsTemplate, null, state.currentId ? '' : 'disabled'),
    el('div', { class: 'ctx-title hint' }, T('Nei modelli: {{data}} {{ora}} {{giorno}} {{mese}}')));
  newMenu.hidden = false;
  const r = $('#btn-new-menu').getBoundingClientRect();
  newMenu.style.top = `${r.bottom + 4}px`;
  newMenu.style.left = `${Math.max(4, Math.min(r.right - newMenu.offsetWidth, innerWidth - newMenu.offsetWidth - 4))}px`;
}
async function saveAsTemplate() {
  const n = state.items.get(state.currentId);
  if (!n) { toast(T('Apri prima una nota')); return; }
  if (n.protected) { toast(T('Le note protette non si possono usare come modello')); return; }
  await flushSave();
  const cur = state.items.get(n.id);
  const name = prompt(T('Nome del modello:'), cur.title || T('Il mio modello'));
  if (!name?.trim()) return;
  await saveItem({ id: C.randomId(), type: 'template', name: name.trim(), title: cur.title || '', html: cur.html || '', tags: cur.tags || [] });
  toast(T('⭐ Modello salvato: lo trovi nel menu ▾ accanto a “＋ Nota”'), 4500);
}
$('#btn-new-menu').addEventListener('click', e => { e.stopPropagation(); newMenu.hidden ? openNewMenu() : closeMenus(); });
document.addEventListener('mousedown', e => {
  if (!newMenu.hidden && !newMenu.contains(e.target) && e.target !== $('#btn-new-menu')) closeMenus();
  if (!$('#search-help').hidden && !$('#search-help').contains(e.target) && e.target !== $('#btn-search-help')) $('#search-help').hidden = true;
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeMenus(); $('#search-help').hidden = true; } });

/* ---------- autosave ---------- */
function scheduleSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveCurrent, 600);
  $('#editor-foot').textContent = T('Modifiche non salvate…');
}
async function flushSave() {
  if (state.saveTimer) { clearTimeout(state.saveTimer); await saveCurrent(); }
}
async function saveCurrent() {
  state.saveTimer = null;
  const n = state.items.get(state.currentId);
  if (!n || !state.key) return;
  if (!isOpenable(n) || n.trashedAt) return; // locked or in the trash: nothing to save
  const title = $('#note-title').value;
  let notebookId = $('#note-nb').value || null;
  try {
    if (noteIsProtected(n.id, notebookId)) await inlineLiveImages(); else await externalizeImages(n.id);
  } catch (ex) { console.warn('images', ex); }
  if (state.currentId !== n.id) return;
  const html = editorHTML();
  const prevHtml = n.protected ? state.plainHtml.get(n.id) : n.html;
  if (title === n.title && html === prevHtml && notebookId === (n.notebookId || null)) {
    $('#editor-foot').textContent = T("Modificata {0} · cifrata AES-256-GCM", fmtDate(n.updatedAt));
    return;
  }
  let fields;
  try { fields = await contentFields(n, html, notebookId); }
  catch (ex) { // e.g. moved to a protected, locked notebook: it stays where it was
    toast(ex.message, 4500);
    notebookId = n.notebookId || null;
    $('#note-nb').value = notebookId || '';
    fields = await contentFields(n, html, notebookId);
  }
  // the first change after a sync always saves the synced version: it is the base for automatic merges
  if (html !== prevHtml || title !== n.title) await maybeRevision(n, n.updatedAt <= (state.lastSyncAt || 0));
  const saved = await saveItem({ ...n, title, notebookId, ...fields });
  if (saved.protected) state.plainHtml.set(n.id, html); else state.plainHtml.delete(n.id);
  $('#btn-notekey').classList.toggle('on', !!saved.protected);
  $('#editor-foot').textContent = T("Salvata {0} · cifrata AES-256-GCM", fmtDate(saved.updatedAt)) + (saved.protected ? T(' · 🔑 doppia cifratura') : '');
  renderList(); renderSidebar();
}
$('#note-title').addEventListener('input', scheduleSave);
$('#note-nb').addEventListener('change', () => { updateNbDot(); scheduleSave(); });
$('#editor').addEventListener('input', scheduleSave);

/** HTML of the note without the temporary interface states (image selection, OCR in progress). */
function editorHTML() {
  const clone = $('#editor').cloneNode(true);
  embeds.strip(clone);
  vault.strip(clone);
  for (const f of ext.strips || []) f(clone);
  clone.querySelectorAll('.img-sel, .ocr-pending, .ocr-busy, .blk-sel, .broken, .trashed').forEach(e => e.classList.remove('img-sel', 'ocr-pending', 'ocr-busy', 'blk-sel', 'broken', 'trashed'));
  clone.querySelectorAll('[class=""]').forEach(e => e.removeAttribute('class'));
  clone.querySelectorAll('a[title]').forEach(a => a.removeAttribute('title'));
  clone.querySelectorAll('.pm-caret').forEach(m => m.remove()); // marker of the "paste as" bar
  clone.querySelectorAll('img[data-att]').forEach(i => { i.removeAttribute('src'); i.classList.remove('img-missing'); if (!i.className) i.removeAttribute('class'); });
  return clone.innerHTML;
}
window.addEventListener('pagehide', () => { if (state.saveTimer) saveCurrent(); });

/* ---------- password of a single note ---------- */
async function protectCurrent(password) {
  let n = state.items.get(state.currentId);
  if (!n) return;
  if (n.protected?.nb) { toast(T('La nota è già protetta dalla password del suo quaderno')); return; }
  await flushSave();
  n = state.items.get(n.id); // flushSave stored a new copy (title / text just typed): use that one
  await inlineLiveImages(); // the images go inside the doubly encrypted content
  const html = editorHTML();
  await maybeRevision(n, true);
  const salt = C.newSalt();
  const key = await C.deriveNoteKey(password, salt);
  const aad = 'note:' + n.id;
  const inner = await C.encryptJSON(key, aad, { html });
  await saveItem({ ...n, html: '', protected: { salt, iterations: C.PBKDF2_ITERATIONS, aad, ...inner } });
  state.noteKeys.set(n.id, key);
  state.plainHtml.set(n.id, html);
  $('#btn-notekey').classList.add('on');
  $('#editor-foot').textContent = T('Nota protetta · 🔑 doppia cifratura');
  renderList();
}

async function unprotectCurrent() {
  const n = state.items.get(state.currentId);
  if (!n?.protected || n.protected.nb || !state.noteKeys.has(n.id)) return;
  await flushSave();
  const { protected: _p, ...rest } = state.items.get(n.id);
  const html = editorHTML();
  // inside a protected notebook it goes back under the notebook password
  await saveItem({ ...rest, ...(await contentFields({ ...rest }, html, rest.notebookId)) });
  forgetNoteKey(n.id);
  $('#btn-notekey').classList.remove('on');
  renderList();
  toast(T('Protezione rimossa'));
}

async function lockCurrentNote() {
  await flushSave();
  forgetNoteKey(state.currentId);
  await openNote(state.currentId);
}

$('#btn-notekey').addEventListener('click', () => {
  const n = state.items.get(state.currentId);
  if (!n) return;
  if (!n.protected) {
    $('#np-pass').value = $('#np-pass2').value = ''; $('#np-msg').textContent = '';
    $('#dlg-notepass').dataset.mode = 'set';
    $('#dlg-notepass').showModal();
  } else if (n.protected.nb) {
    const nb = state.items.get(n.protected.nb);
    toast(T("Protetta dalla password del quaderno “{0}”: si gestisce dal quaderno (🔑 nella barra laterale)", nb?.name || '?'), 5000);
  } else if (state.noteKeys.has(n.id)) {
    $('#dlg-noteprot').showModal();
  } else {
    $('#note-unlock-pass').focus();
  }
});
$('#np-cancel').addEventListener('click', () => $('#dlg-notepass').close());
$('#form-notepass').addEventListener('submit', async e => {
  e.preventDefault();
  const p1 = $('#np-pass').value, p2 = $('#np-pass2').value;
  if (p1 !== p2) { $('#np-msg').textContent = T('Le password non coincidono'); return; }
  if (p1.length < 4) { $('#np-msg').textContent = T('Minimo 4 caratteri'); return; }
  $('#np-msg').textContent = T('Cifratura…');
  try {
    if ($('#dlg-notepass').dataset.mode === 'change') await unprotectCurrent();
    await protectCurrent(p1);
    $('#dlg-notepass').close();
    toast(T('🔑 Nota protetta'));
  } catch (ex) { $('#np-msg').textContent = ex.message; }
});
$('#nk-close').addEventListener('click', () => $('#dlg-noteprot').close());
$('#nk-lock').addEventListener('click', async () => { $('#dlg-noteprot').close(); await lockCurrentNote(); });
$('#nk-remove').addEventListener('click', async () => {
  if (!confirm(T('Rimuovere la password da questa nota? Resterà protetta solo dalla password dell\'archivio.'))) return;
  $('#dlg-noteprot').close();
  await unprotectCurrent();
});
$('#nk-change').addEventListener('click', () => {
  $('#dlg-noteprot').close();
  $('#np-pass').value = $('#np-pass2').value = ''; $('#np-msg').textContent = '';
  $('#dlg-notepass').dataset.mode = 'change';
  $('#dlg-notepass').showModal();
});

$('#form-note-unlock').addEventListener('submit', async e => {
  e.preventDefault();
  const n = state.items.get(state.currentId);
  if (!n?.protected) return;
  const btn = $('#btn-note-unlock'), err = $('#note-unlock-err');
  btn.disabled = true; err.textContent = '';
  try {
    if (n.protected.nb) await unlockNotebook(n.protected.nb, $('#note-unlock-pass').value);
    else {
      const key = await C.deriveNoteKey($('#note-unlock-pass').value, n.protected.salt, n.protected.iterations);
      const { html } = await C.decryptJSON(key, innerAad(n), n.protected); // fails if the password is wrong
      state.noteKeys.set(n.id, key);
      state.plainHtml.set(n.id, html);
    }
    await openNote(n.id);
  } catch {
    err.textContent = T('Password errata');
    $('#note-unlock-pass').select();
    pulse(document.querySelector(`.note-item[data-id="${CSS.escape(n.id)}"] .note-ring`), 'shake');
  } finally { btn.disabled = false; }
});

/* ---------- editor: toolbar ---------- */
const editor = $('#editor');
document.execCommand('defaultParagraphSeparator', false, 'p');
const blocks = initBlocks(editor, $('#editor-area'), () => scheduleSave(), msg => toast(msg, 2500),
  (act, list) => { if (act === 'dedup') removeDuplicates(list); });
const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const secureClip = initSecureClipboard({
  root: $('#screen-app'), isDesktop: drive.isDesktop, invoke,
  getSeconds: () => settings.clipSecs, toast,
});
const linkMenu = initLinkMenu(editor, {
  isDesktop: drive.isDesktop,
  invoke,
  openDefault: href => openExternal(href),
  onChange: () => scheduleSave(),
  copy: text => secureClip.copyText(text),
  toast,
});
const noteLinks = initNoteLinks(editor, {
  search: q => {
    const f = fold(q.trim());
    return notes().filter(n => n.id !== state.currentId && (!f || fold(n.title).includes(f)))
      .sort((a, b) => (fold(a.title).startsWith(f) ? 0 : 1) - (fold(b.title).startsWith(f) ? 0 : 1))
      .map(n => ({ id: n.id, title: n.title || noteTexts(n).text.slice(0, 40) }));
  },
  resolveTitle: t => notes().find(n => fold(n.title).trim() === fold(t).trim())?.id || null,
  create: async title => {
    const cur = state.items.get(state.currentId);
    const n = await createNote({ title, notebookId: cur?.notebookId ?? undefined, open: false });
    if (!n) throw new Error(T('Nota non creata'));
    return n.id;
  },
  titleOf: id => {
    const n = state.items.get(id);
    return n?.type === 'note' ? { title: n.title || noteTexts(n).text.slice(0, 40) || T('Senza titolo'), trashed: !!n.trashedAt } : null;
  },
  onChange: () => scheduleSave(),
  toast,
});
$('#btn-notelink').addEventListener('click', () => noteLinks.insertTrigger());

// Automatic links: http(s) addresses become links as soon as you finish typing them
let linkTimer = null;
editor.addEventListener('input', () => {
  clearTimeout(linkTimer);
  linkTimer = setTimeout(() => { if (linkify(editor)) scheduleSave(); }, 250);
});
editor.addEventListener('blur', () => { if (linkify(editor, { force: true })) scheduleSave(); });
$('#toolbar').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); }); // keeps the selection
$('#toolbar').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  editor.focus();
  if (b.dataset.cmd) document.execCommand(b.dataset.cmd);
  else if (b.dataset.block) document.execCommand('formatBlock', false, `<${b.dataset.block}>`);
  else return;
  scheduleSave();
});

$('#btn-check').addEventListener('click', () => {
  editor.focus();
  const ul = currentList();
  if (ul?.tagName === 'UL') ul.classList.toggle('checklist');
  else {
    document.execCommand('insertUnorderedList');
    currentList()?.classList.add('checklist');
  }
  scheduleSave();
});
function currentList() {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  let node = sel.anchorNode;
  if (node?.nodeType === 3) node = node.parentElement;
  const list = node?.closest('ul,ol');
  return list && editor.contains(list) ? list : null;
}

/* ---------- duplicate removal ----------
 * Bulleted/numbered lists/checklists: repeated items are removed (the first one stays).
 * Selected blocks: repeated paragraphs are removed. Paragraph with lines (Shift+Enter): repeated lines are removed.
 * Comparison ignores case and spaces. Empty items are left alone. Ctrl+Z undoes.
 */
const dupKey = el => (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Text of the item without its sub-lists. */
function ownText(li) {
  const c = li.cloneNode(true);
  c.querySelectorAll('ul, ol').forEach(x => x.remove());
  return dupKey(c);
}

function dedupList(list) {
  let removed = 0;
  const kept = new Map(); // text -> first item with that text
  for (const li of [...list.children].filter(c => c.tagName === 'LI')) {
    const key = ownText(li);
    if (!key) continue; // empty items are left alone
    const first = kept.get(key);
    if (!first) { kept.set(key, li); continue; }
    // duplicate: its sub-items, if any, move to the item that stays
    li.querySelectorAll(':scope > ul, :scope > ol').forEach(sub => {
      const target = first.querySelector(`:scope > ${sub.tagName.toLowerCase()}`);
      if (target) target.append(...sub.children); else first.append(sub);
    });
    li.remove();
    removed++;
  }
  for (const li of kept.values()) {
    li.querySelectorAll(':scope > ul, :scope > ol').forEach(sub => { removed += dedupList(sub); });
  }
  return removed;
}

function dedupLines(p) {
  // lines separated by <br> in the same paragraph
  const lines = [[]];
  for (const n of [...p.childNodes]) {
    if (n.nodeName === 'BR') lines.push([]); else lines[lines.length - 1].push(n);
  }
  const seen = new Set();
  const keep = [];
  let removed = 0;
  for (const nodes of lines) {
    const key = nodes.map(n => n.textContent).join('').replace(/\s+/g, ' ').trim().toLowerCase();
    if (key && seen.has(key)) { removed++; continue; }
    if (key) seen.add(key);
    keep.push(nodes);
  }
  if (!removed) return 0;
  p.replaceChildren();
  keep.forEach((nodes, i) => { if (i) p.append(document.createElement('br')); p.append(...nodes); });
  return removed;
}

function removeDuplicates(targets) {
  if (!targets?.length) {
    const caretBlock = blocks.topBlock(getSelection().anchorNode);
    if (caretBlock && /^(UL|OL)$/.test(caretBlock.tagName)) targets = [caretBlock];
    else if (caretBlock?.tagName === 'P' && caretBlock.querySelector('br')) targets = [caretBlock];
    else targets = [...editor.querySelectorAll(':scope > ul, :scope > ol')];
  }
  if (!targets.length) { toast(T('Nessuna lista nella nota')); return; }
  blocks.snapshot();
  let removed = 0;
  const seenBlocks = new Set();
  for (const b of targets) {
    if (!editor.contains(b)) continue;
    if (/^(UL|OL)$/.test(b.tagName)) { removed += dedupList(b); continue; }
    if (targets.length === 1 && b.querySelector('br')) { removed += dedupLines(b); continue; }
    const key = dupKey(b); // several selected blocks: each paragraph is an item
    if (!key || b.querySelector('img')) continue;
    if (seenBlocks.has(key)) { b.remove(); removed++; } else seenBlocks.add(key);
  }
  blocks.normalize();
  if (removed) { scheduleSave(); toast(Tp(removed, 'Rimosso 1 duplicato · Ctrl+Z per annullare', 'Rimossi {0} duplicati · Ctrl+Z per annullare'), 3500); }
  else toast(T('Nessun duplicato trovato'));
}
$('#btn-dedup').addEventListener('click', () => removeDuplicates(blocks.selected()));

$('#btn-link').addEventListener('click', () => {
  const url = prompt(T('Indirizzo del link (https://…):'), 'https://');
  if (!url || !/^(https?:|mailto:)/i.test(url)) return;
  editor.focus();
  document.execCommand('createLink', false, url);
  scheduleSave();
});

editor.addEventListener('click', e => {
  const pdfBlk = e.target.closest?.('.pdf-att');
  if (pdfBlk && editor.contains(pdfBlk)) { selectImage(null); openPdfBlock(pdfBlk); return; }
  selectImage(e.target.tagName === 'IMG' ? e.target : null);
  if (e.target.tagName === 'IMG') { blocks.select([blocks.topBlock(e.target)]); return; } // Del deletes the image
  const li = e.target.closest('ul.checklist > li');
  if (li && e.offsetX < 26) { li.classList.toggle('checked'); scheduleSave(); return; }
  const a = e.target.closest('a[href]');
  const nm = a?.getAttribute('href').match(NOTE_HREF_RE);
  if (nm) { // link to another note: one click opens it
    e.preventDefault();
    const target = state.items.get(nm[1]);
    if (!target || target.type !== 'note') toast(T('La nota collegata è stata eliminata'));
    else openNote(target.id);
    return;
  }
  if (a && (e.ctrlKey || e.metaKey)) openExternal(a.href);
});

/** Open a link in the system browser (desktop) or in a new tab (web). */
function openExternal(href) {
  if (!/^(https?:|mailto:)/i.test(href)) return;
  if (drive.isDesktop) window.__TAURI__.core.invoke('plugin:opener|open_url', { url: href }).catch(() => {});
  else window.open(href, '_blank', 'noopener');
}

/* ---------- images ---------- */
$('#btn-image').addEventListener('click', () => pickFile($('#file-image')));
$('#file-image').addEventListener('change', async e => {
  await insertImages([...e.target.files]);
  e.target.value = '';
});

async function resizeImage(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const png = file.type === 'image/png' && file.size < 400_000; // small screenshots: crisp PNG
  return canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85);
}

async function insertImages(files, showText = false) {
  const imgs = files.filter(f => f.type.startsWith('image/'));
  if (!imgs.length) return;
  editor.focus();
  const noteId = state.currentId;
  for (const f of imgs) {
    try {
      const src = await resizeImage(f);
      const d = dataUrlBytes(src);
      if (d && !noteIsProtected(noteId)) {
        // separate encrypted attachment: the note stays light and editing its text doesn't re-upload the image
        const attId = await storeAttachment(noteId, f.name || 'image', d.mime, d.bytes);
        const url = attUrl(attId, d.bytes, d.mime);
        editor.focus();
        document.execCommand('insertHTML', false, `<img src="${url}" data-att="${attId}" alt=""><p><br></p>`);
      } else document.execCommand('insertHTML', false, `<img src="${src}" alt=""><p><br></p>`);
    } catch { toast(T("Immagine non supportata: {0}", f.name)); }
  }
  scheduleSave();
  // always OCR: the text stays hidden in the image but is searchable
  const fresh = [...editor.querySelectorAll('img:not([data-ocr])')];
  if (showText) await revealOcr(fresh);
  else indexImages(state.currentId, fresh);
}

/* ---------- images as separate encrypted attachments ----------
 * New images are stored like PDFs (encrypted pieces, see storeAttachment) and the note keeps only
 * <img data-att="…">: the note stays light and editing its text doesn't re-upload the photos.
 * In a protected note (own password or protected notebook) images stay inside the note, so they get the
 * double encryption too. Older notes are converted the first time they are saved. */
state.imgUrls = new Map(); // attachment id -> blob: address (only while unlocked)
const IMG_EXTERNAL_MIN = 24_000; // smaller inline images (icons…) stay in the note
function dataUrlBytes(src) {
  const m = (src || '').match(/^data:(image\/[\w+.-]+);base64,(.*)$/);
  return m ? { mime: m[1], bytes: C.fromB64(m[2]) } : null;
}
function attUrl(attId, bytes, mime) {
  if (!state.imgUrls.has(attId)) state.imgUrls.set(attId, URL.createObjectURL(new Blob([bytes], { type: mime || 'image/jpeg' })));
  return state.imgUrls.get(attId);
}
function noteIsProtected(noteId, nbId) {
  const n = state.items.get(noteId);
  if (n?.protected) return true;
  const nb = state.items.get(nbId === undefined ? n?.notebookId : nbId);
  return !!nb?.protected;
}
/** Give the attachment images of the editor (or of root) their picture. */
async function showAttImages(root = editor) {
  for (const img of [...root.querySelectorAll('img[data-att]')]) {
    const id = img.getAttribute('data-att');
    try {
      const meta = state.items.get(id);
      img.src = state.imgUrls.get(id) || attUrl(id, await loadAttachment(id), meta?.mime);
      img.classList.remove('img-missing');
    } catch (ex) {
      img.classList.add('img-missing');
      img.alt = ex.message;
      img.title = ex.message;
    }
  }
}
/** Inline images of the open note → attachments. */
async function externalizeImages(noteId) {
  for (const img of [...editor.querySelectorAll('img[src^="data:"]:not([data-att])')]) {
    if (img.closest('.pdf-att')) continue;
    const d = dataUrlBytes(img.getAttribute('src'));
    if (!d || d.bytes.length < IMG_EXTERNAL_MIN) continue;
    const attId = await storeAttachment(noteId, 'image', d.mime, d.bytes);
    if (state.currentId !== noteId || !editor.contains(img)) return;
    img.setAttribute('data-att', attId);
    img.src = attUrl(attId, d.bytes, d.mime);
  }
}
const toDataUrl = (bytes, mime) => `data:${mime || 'image/jpeg'};base64,${C.toB64(bytes)}`;
/** Attachment images of the open note → back inside the note (it is being protected). */
async function inlineLiveImages() {
  for (const img of [...editor.querySelectorAll('img[data-att]')]) {
    const id = img.getAttribute('data-att');
    try {
      img.src = toDataUrl(await loadAttachment(id), state.items.get(id)?.mime);
      img.removeAttribute('data-att');
    } catch { /* not available: it stays an attachment */ }
  }
}
/** Copy of an HTML with the attachment images as data: addresses (exports, shared files). */
async function inlineAttImages(html) {
  if (!/data-att=/.test(html) || !/<img/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const img of [...doc.querySelectorAll('img[data-att]')]) {
    const id = img.getAttribute('data-att');
    try { img.setAttribute('src', toDataUrl(await loadAttachment(id), state.items.get(id)?.mime)); img.removeAttribute('data-att'); }
    catch { img.remove(); }
  }
  return doc.body.innerHTML;
}

/* ---------- OCR ----------
 * Each image gets a data-ocr attribute with the recognised text ("" = no text).
 * The text is hidden but travels encrypted and synced with the note, and search finds it.
 * The OCR button shows it in a box below the image; a second click hides it,
 * keeping any corrections made in the box.
 */
const OCR_MAX = 20000;
let selectedImg = null;
let ocrForeground = false;
let bgPending = 0;
const bgQueued = new Set(); // src already queued, so the same image is not recognised twice

function selectImage(img) {
  if (selectedImg && selectedImg !== img) selectedImg.classList.remove('img-sel');
  selectedImg = img;
  img?.classList.add('img-sel');
}

function escapeHTML(t) {
  return t.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function ocrBlockHTML(text) {
  return text.split(/\n{2,}/).map(par => `<p>${escapeHTML(par).replace(/\n/g, '<br>')}</p>`).join('');
}
const hostOf = img => blocks.topBlock(img) || img;
function boxOf(img) {
  const n = hostOf(img).nextElementSibling;
  return n?.classList.contains('ocr-text') ? n : null;
}
function boxText(box) {
  const paras = [...box.querySelectorAll('p')].map(p => p.innerText.trim()).filter(Boolean);
  return (paras.length ? paras.join('\n\n') : box.innerText.trim()).slice(0, OCR_MAX);
}
function updateOcrBadge() {
  const b = $('#ocr-bg');
  b.hidden = bgPending <= 0;
  b.textContent = Tp(bgPending, '🔤 indicizzo immagine…', '🔤 indicizzo {0} immagini…');
}

/** Save the text recognised in the image (in the editor if the note is open, otherwise in the saved note). */
const imgKey = i => i.getAttribute('data-att') || i.getAttribute('src');
async function storeOcr(noteId, src, text) {
  text = (text || '').slice(0, OCR_MAX);
  if (state.currentId === noteId) {
    const img = [...editor.querySelectorAll('img')].find(i => imgKey(i) === src && !i.hasAttribute('data-ocr'));
    if (img) { img.setAttribute('data-ocr', text); scheduleSave(); }
    return;
  }
  const n = state.items.get(noteId);
  if (!n || !state.key) return;
  const doc = new DOMParser().parseFromString(n.html || '', 'text/html');
  const img = [...doc.querySelectorAll('img')].find(i => imgKey(i) === src && !i.hasAttribute('data-ocr'));
  if (!img) return;
  img.setAttribute('data-ocr', text);
  await saveItem({ ...n, html: doc.body.innerHTML });
  renderList();
}

/** Background OCR, queued, without showing anything in the note. */
async function indexImages(noteId, imgs) {
  // key = attachment id (or the data: address of inline images); the image is read from its current src
  const byKey = new Map(imgs.filter(i => i.getAttribute('src')).map(i => [imgKey(i), i.getAttribute('src')]));
  const srcs = [...byKey.keys()].filter(s => s && !bgQueued.has(s));
  if (!srcs.length || !noteId) return;
  srcs.forEach(s => bgQueued.add(s));
  bgPending += srcs.length; updateOcrBadge();
  for (const src of srcs) {
    try {
      if (!state.key) continue;
      const { text } = await recognize(byKey.get(src));
      if (state.key) await storeOcr(noteId, src, text);
    } catch (ex) {
      console.warn(T('OCR in background non riuscito'), ex);
    } finally {
      bgQueued.delete(src);
      bgPending = Math.max(0, bgPending - 1); updateOcrBadge();
    }
  }
}

/** Show the OCR text below the images (recognising it right away if not ready yet). */
async function revealOcr(imgs) {
  if (!imgs.length) return;
  if (ocrForeground) { toast(T('OCR già in corso…')); return; }
  ocrForeground = true;
  const noteId = state.currentId;
  const foot = $('#editor-foot');
  let shown = 0;
  try {
    for (const [i, img] of imgs.entries()) {
      if (state.currentId !== noteId || !editor.contains(img)) break;
      if (!img.hasAttribute('data-ocr')) {
        img.classList.add('ocr-busy');
        const label = imgs.length > 1 ? T(" (immagine {0}/{1})", i + 1, imgs.length) : '';
        const { text } = await recognize(img.getAttribute('src'), p => {
          foot.textContent = `OCR${label}: ${p.status} ${p.progress}%` +
            (p.status.startsWith('caricamento') ? T(' · solo la prima volta') : '');
        });
        img.classList.remove('ocr-busy');
        if (state.currentId !== noteId || !editor.contains(img)) break;
        if (!img.hasAttribute('data-ocr')) img.setAttribute('data-ocr', text.slice(0, OCR_MAX));
      }
      const text = img.getAttribute('data-ocr');
      if (!text || boxOf(img)) continue;
      const box = document.createElement('blockquote');
      box.className = 'ocr-text';
      box.innerHTML = ocrBlockHTML(text);
      hostOf(img).after(box);
      shown++;
    }
    if (state.currentId === noteId) {
      scheduleSave();
      toast(shown ? Tp(shown, 'Testo mostrato per 1 immagine', 'Testo mostrato per {0} immagini') : T('Nessun testo riconosciuto nelle immagini'));
    }
  } catch (ex) {
    toast(T('OCR non riuscito: ') + ex.message, 6000);
  } finally {
    editor.querySelectorAll('.ocr-busy').forEach(e => e.classList.remove('ocr-busy'));
    ocrForeground = false;
  }
}

/** Hide the boxes: the text (with corrections) goes back into the image and stays searchable. */
function hideOcr(imgs) {
  let n = 0;
  for (const img of imgs) {
    const box = boxOf(img);
    if (!box) continue;
    img.setAttribute('data-ocr', boxText(box));
    box.remove();
    n++;
  }
  if (n) { scheduleSave(); toast(T('Testo nascosto: resta ricercabile')); }
}

$('#btn-ocr').addEventListener('click', () => {
  const target = selectedImg && editor.contains(selectedImg) ? [selectedImg] : [...editor.querySelectorAll('img')];
  if (!target.length) return pickFile($('#file-ocr')); // no images: pick/take a photo to scan
  if (target.every(img => boxOf(img))) hideOcr(target);
  else revealOcr(target.filter(img => !boxOf(img)));
});
$('#file-ocr').addEventListener('change', async e => {
  await insertImages([...e.target.files], true);
  e.target.value = '';
});

const pasteCtl = initPaste({
  editor, sanitize, onChange: () => scheduleSave(), linkify, renderEmbeds: () => embeds.render(), snapshot: () => blocks.snapshot(),
});
editor.addEventListener('paste', async e => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.some(f => f.type === 'application/pdf')) {
    e.preventDefault();
    await insertPdfs(files.filter(f => f.type === 'application/pdf'));
    await insertImages(files.filter(f => f.type.startsWith('image/')));
    return;
  }
  if (files.some(f => f.type.startsWith('image/'))) {
    e.preventDefault();
    await insertImages(files);
    return;
  }
  // text: keeps the formatting, with the "paste as" bar (see paste.js)
  if (pasteCtl.handle(e)) return;
  setTimeout(() => { if (linkify(editor, { force: true })) scheduleSave(); }, 0);
});
editor.addEventListener('dragover', e => e.preventDefault());
editor.addEventListener('drop', async e => {
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) {
    e.preventDefault();
    await insertPdfs(files.filter(f => f.type === 'application/pdf'));
    await insertImages(files);
  }
});

/* ---------- Drive sync ---------- */
function updateSyncStatus(text) {
  const s = text ||
    (cloud.isConnected() ? T('Drive: collegato') : settings.driveLinked ? T('Drive: da riconnettere') : T('Drive: non collegato'));
  const short = s.replace(/^Drive:\s*/, '');
  $('#sync-status').textContent = short.charAt(0).toUpperCase() + short.slice(1);
  $('#sync-status').title = s;
}

function scheduleSync() {
  for (const f of ext.onChange || []) f(); // e.g. the vault file (vaultsui.js)
  if (!cloud.isConnected()) return;
  clearTimeout(state.syncTimer);
  state.syncTimer = setTimeout(doSync, 4000);
}
setInterval(() => { if (state.key && cloud.isConnected()) doSync(); }, 120_000);

/** Records changed by a sync: decrypt again and refresh the open note if it changed elsewhere. */
async function reloadAfterSync() {
  const cur = state.items.get(state.currentId);
  await loadItems();
  const fresh = state.items.get(state.currentId);
  if (state.currentId && !fresh) closeEditor();
  else if (fresh && cur && fresh.updatedAt !== cur.updatedAt && !state.saveTimer) {
    state.plainHtml.delete(fresh.id); // content changed elsewhere: it must be decrypted again
    await openNote(fresh.id);
  }
  renderAll();
}

/* ---------- sync of the shared notebooks (spaces.js), independent of the personal cloud ---------- */
let spaceSyncTimer = null;
function scheduleSpaceSync() { clearTimeout(spaceSyncTimer); spaceSyncTimer = setTimeout(() => syncSpaces(), 5000); }
async function syncSpaces({ quiet = true } = {}) {
  if (!ext.spaces || !state.key || state.decoy) return;
  const key = state.key;
  await flushSave();
  const res = await ext.spaces.syncAll({ quiet });
  if (!res || state.key !== key) return;
  for (const rec of res.conflicts) {
    try {
      const r = ext.spaces.route(rec._space);
      const obj = await C.decryptJSON(r.key, rec.id, rec);
      if (obj.type !== 'note') continue;
      await saveItem({ ...obj, conflictOf: rec.id, conflictAt: Date.now(), id: C.randomId(), updatedAt: rec.updatedAt });
    } catch (ex) { console.warn('space conflict copy', ex); }
  }
  if (res.down || res.conflicts.length) await reloadAfterSync();
  for (const rec of res.conflicts) { try { await autoMerge(rec.id, { quiet: true }); } catch (ex) { console.warn('space merge', ex); } }
}

async function doSync() {
  if (state.syncing || !state.key) return;
  if (!cloud.isConnected()) { updateSyncStatus(); syncSpaces(); return; }
  state.syncing = true;
  updateSyncStatus(T('Drive: sincronizzazione…'));
  // The vault can be locked while the sync runs (auto-lock, app in the background): keep the key of
  // this run so the local copies of conflicting notes are still saved, then stop before the UI work.
  const key = state.key;
  try {
    await flushSave();
    const res = await sync({ lazyAttachments: settings.lazyAtt });
    const stillOpen = () => state.key === key;
    for (const rec of res.conflicts) {
      try {
        const obj = await C.decryptJSON(key, rec.id, rec);
        // notes only: for the other items the most recent version wins
        if (obj.type !== 'note') continue;
        const copy = { ...obj, conflictOf: rec.id, conflictAt: Date.now() };
        if (stillOpen()) await saveItem({ ...copy, id: C.randomId(), updatedAt: rec.updatedAt });
        else {
          const id = C.randomId();
          await db.putItem({ id, ...(await C.encryptJSON(key, id, copy)), updatedAt: Date.now(), deleted: false, dirty: true });
        }
      } catch (ex) { console.warn('conflict copy', ex); }
    }
    if (!stillOpen()) return; // locked meanwhile: the data is saved, the interface is rebuilt at unlock
    if (res.down || res.conflicts.length) {
      state.meta = await db.getMeta('vault');
      await reloadAfterSync();
    }
    state.lastSyncAt = Date.now();
    // try to merge the conflicting notes automatically (only if no part was changed differently on both sides)
    let merged = 0;
    for (const rec of res.conflicts) { try { if (await autoMerge(rec.id, { quiet: true })) merged++; } catch (ex) { console.warn('auto merge', ex); } }
    if (merged) { renderAll(); if (state.currentId) await openNote(state.currentId); }
    const t = new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    updateSyncStatus(T("Drive: sincronizzato {0} (↑{1} ↓{2})", t, res.up, res.down));
    if (merged) toast(Tp(merged, '⇄ Una nota modificata su due dispositivi: modifiche unite automaticamente', '⇄ {0} note modificate su due dispositivi: modifiche unite automaticamente'), 6000);
    if (res.conflicts.length > merged) toast(Tp(res.conflicts.length - merged, '⚠ Una nota modificata su due dispositivi: aprila per scegliere la versione', '⚠ {0} note modificate su due dispositivi: aprile per scegliere la versione'), 7000);
    syncSpaces();
  } catch (ex) {
    if (ex.message === 'DRIVE_AUTH') updateSyncStatus(T('Drive: sessione scaduta, premi Sincronizza'));
    else { updateSyncStatus(T('Drive: errore')); toast(ex.message, 7000); }
  } finally { state.syncing = false; }
}

$('#btn-sync').addEventListener('click', async () => {
  // only shared notebooks and no personal cloud configured: sync just those
  if (!cloud.isConnected() && !cloudConfigured() && ext.spaces) { await syncSpaces({ quiet: false }); updateSyncStatus(); return; }
  try {
    if (!cloud.isConnected()) {
      await cloudConnect(true);
      settings.driveLinked = true;
    }
    await doSync();
  } catch (ex) { toast(ex.message, 6000); updateSyncStatus(); }
});

/* ---------- settings ---------- */
const dlg = $('#dlg-settings');
const smsg = t => { $('#settings-msg').textContent = t; };
$('#btn-settings').addEventListener('click', () => {
  $('#client-id').value = settings.clientId;
  $('#client-secret').value = settings.clientSecret;
  $('#cloud-provider').value = cloud.provider();
  $('#ms-client-id').value = settings.msClientId;
  $('#ms-tenant').value = localStorage.getItem('sc.msTenant') || '';
  $('#ms-tenant').placeholder = onedrive.builtinClient?.tenant || onedrive.DEFAULT_TENANT;
  $('#ms-scope').value = settings.msScope;
  showCloudFields();
  const al = $('#autolock');
  if (![...al.options].some(o => Number(o.value) === settings.autolock)) al.append(new Option(Tp(settings.autolock, '{0} minuto', '{0} minuti'), settings.autolock));
  al.value = String(settings.autolock);
  $('#autolock-warn').hidden = settings.autolock !== 0;
  $('#lock-hide').value = String(settings.lockHide);
  $('#lazy-att').value = settings.lazyAtt ? '1' : '0';
  $('#clip-secs').value = settings.clipSecs;
  $('#quick-key').value = settings.quickKey;
  smsg('');
  refreshBioUi();
  refreshKdfUi();
  dlg.showModal();
});
$('#client-id').addEventListener('change', e => { settings.clientId = e.target.value; });
$('#ms-client-id').addEventListener('change', e => { settings.msClientId = e.target.value; });
$('#ms-tenant').addEventListener('change', e => { settings.msTenant = e.target.value; });
$('#ms-scope').addEventListener('change', e => { settings.msScope = e.target.value; });
function showCloudFields() {
  const p = $('#cloud-provider').value;
  $('.cloud-google').hidden = p !== 'google';
  $('.cloud-onedrive').hidden = p !== 'onedrive';
  ext.targets?.show(p);
  $('#btn-connect').textContent = T('Collega {0}', cloud.label($('#cloud-provider').value));
}
/** Switch service: disconnect the old one and mark every record to upload, so the whole vault moves. */
$('#cloud-provider').addEventListener('change', async e => {
  const next = e.target.value;
  if (next === cloud.provider()) { showCloudFields(); return; }
  // attachment pieces not downloaded yet must come from the old service before leaving it
  const stubs = (await db.getAllItems()).filter(r => r.stub);
  if (stubs.length) {
    if (!cloud.isConnected()) { e.target.value = cloud.provider(); smsg(T('Prima collegati a {0}: alcuni allegati non sono ancora scaricati su questo dispositivo.', cloud.label())); return; }
    try { let k = 0; for (const r of stubs) { smsg(T('Scarico gli allegati… {0}/{1}', ++k, stubs.length)); await fetchStub(r); } }
    catch (ex) { e.target.value = cloud.provider(); smsg(ex.message); return; }
  }
  cloud.disconnect();
  settings.driveLinked = false;
  cloud.setProvider(next);
  for (const r of await db.getAllItems()) if (!r.stub) await db.putItem({ ...r, dirty: true });
  $('#sync-name').textContent = cloud.label();
  showCloudFields();
  updateSyncStatus();
  smsg(T('Servizio cambiato in {0}: premi “Collega” e l\'archivio verrà copiato lì. I file sul servizio precedente restano dove sono.', cloud.label()));
});
$('#client-secret').addEventListener('change', e => { settings.clientSecret = e.target.value; });
$('#autolock').addEventListener('change', e => {
  const v = Number(e.target.value);
  settings.autolock = Number.isFinite(v) ? Math.max(0, Math.min(1440, v)) : 5;
  $('#autolock-warn').hidden = settings.autolock !== 0;
  state.lastActivity = Date.now();
});
$('#lock-hide').addEventListener('change', e => { settings.lockHide = Number(e.target.value); });
$('#lazy-att').addEventListener('change', e => { settings.lazyAtt = e.target.value === '1'; if (!settings.lazyAtt) scheduleSync(); });
$('#clip-secs').addEventListener('change', e => {
  const v = Math.max(0, Math.min(600, Math.round(Number(e.target.value)) || 0));
  settings.clipSecs = v; e.target.value = v;
});
$('#quick-key').addEventListener('change', async e => {
  const prev = settings.quickKey;
  try {
    await registerQuickKey(e.target.value);
    settings.quickKey = e.target.value;
    smsg(e.target.value.trim() ? T("Nota rapida: {0}", e.target.value.trim()) : T('Scorciatoia della nota rapida disattivata'));
  } catch (ex) {
    smsg(String(ex));
    e.target.value = prev;
    registerQuickKey(prev).catch(() => {});
  }
});

$('#btn-connect').addEventListener('click', async () => {
  try {
    if (cloud.provider() === 'google' && !drive.builtinClient) {
      settings.clientId = $('#client-id').value;
      settings.clientSecret = $('#client-secret').value;
    }
    if (cloud.provider() === 'onedrive') {
      if (!onedrive.builtinClient) settings.msClientId = $('#ms-client-id').value;
      settings.msTenant = $('#ms-tenant').value;
      settings.msScope = $('#ms-scope').value;
    }
    if (cloud.isStore(cloud.provider())) ext.targets.save(cloud.provider());
    smsg(signInMsg());
    await cloudConnect(true);
    settings.driveLinked = true;
    smsg(T('{0} collegato. Sincronizzazione in corso…', cloud.label()));
    await doSync();
    smsg(T('{0} collegato e sincronizzato.', cloud.label()));
  } catch (ex) { smsg(ex.message); }
});
$('#btn-disconnect').addEventListener('click', () => {
  cloud.disconnect();
  settings.driveLinked = false;
  updateSyncStatus();
  smsg(T('{0} scollegato (i file cifrati restano lì).', cloud.label()));
});

$('#btn-change-pass').addEventListener('click', async () => {
  const oldP = $('#cp-old').value, newP = $('#cp-new').value;
  if (newP.length < 8) { smsg(T('La nuova password deve avere almeno 8 caratteri')); return; }
  try {
    smsg(T('Aggiornamento…'));
    const cur = await db.getMeta('vault');
    const meta = state.decoy ? await C.changeDecoyPassword(cur, oldP, newP) : await C.changePassword(cur, oldP, newP);
    await db.setMeta('vault', meta);
    state.meta = meta;
    $('#cp-old').value = $('#cp-new').value = '';
    refreshKdfUi();
    smsg(T('Password cambiata. Gli altri dispositivi la useranno dopo la prossima sincronizzazione.'));
    scheduleSync();
  } catch (ex) { smsg(ex.message === T('Password errata') ? T('Password attuale errata') : ex.message); }
});

/* Password derivation: Argon2id for new vaults; older ones (PBKDF2) move with one click, keeping the same password */
function refreshKdfUi() {
  const argon = state.meta?.kdf?.name === 'argon2id';
  $('#kdf-status').textContent = T('Derivazione della chiave dalla password: {0}', C.kdfName(state.meta)) +
    (argon ? '' : T(' · Argon2id resiste molto meglio agli attacchi con schede grafiche.'));
  $('#btn-kdf-upgrade').hidden = argon;
}
$('#btn-kdf-upgrade').addEventListener('click', async () => {
  const p = $('#cp-old').value;
  if (!p) { smsg(T('Scrivi la password attuale nel campo qui sopra, poi premi di nuovo.')); $('#cp-old').focus(); return; }
  if (!confirm(T('Passare ad Argon2id?\n\nLa password resta la stessa e le note non vengono ricifrate. Aggiorna SecretClip anche sugli altri dispositivi: le versioni precedenti alla 0.3 non sapranno più sbloccare l\'archivio.'))) return;
  try {
    smsg(T('Aggiornamento…'));
    const meta = await C.upgradeKdf(await db.getMeta('vault'), p);
    await db.setMeta('vault', meta);
    state.meta = meta;
    $('#cp-old').value = '';
    refreshKdfUi();
    smsg(T('Fatto: l\'archivio ora usa Argon2id.'));
    scheduleSync();
  } catch (ex) { smsg(ex.message === T('Password errata') ? T('Password attuale errata') : ex.message); }
});

$('#btn-import').addEventListener('click', () => pickFile($('#file-import')));
$('#file-import').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  try { await importFiles(files); } catch (ex) { smsg(T('Import non riuscito: ') + ex.message); }
});

/* ====================================================================================
 * Password-protected notebooks
 * ==================================================================================== */
async function unlockNotebook(id, password) {
  const nb = state.items.get(id);
  if (!nb?.protected) return;
  const key = await C.deriveNoteKey(password, nb.protected.salt, nb.protected.iterations);
  await C.decryptJSON(key, 'nbcheck:' + id, nb.protected.check); // fails if the password is wrong
  state.nbKeys.set(id, key);
  // decrypt the notebook's notes right away: so search finds them while it stays unlocked
  for (const n of allNotes()) if (n.protected?.nb === id) { try { await plainOf(n); } catch { /* ignore */ } }
  renderSidebar(); renderList();
}

async function protectNotebook(nb, password) {
  const salt = C.newSalt();
  const key = await C.deriveNoteKey(password, salt);
  const check = await C.encryptJSON(key, 'nbcheck:' + nb.id, { ok: 1 });
  const old = nb.protected ? state.nbKeys.get(nb.id) : null;
  if (nb.protected && !old) throw new Error(T('Sblocca prima il quaderno'));
  await flushSave();
  await saveItem({ ...state.items.get(nb.id), protected: { salt, iterations: C.PBKDF2_ITERATIONS, check } });
  state.nbKeys.set(nb.id, key);
  let k = 0;
  for (const n of allNotes()) {
    if (n.notebookId !== nb.id || (n.protected && !n.protected.nb)) continue; // notes with their own password stay that way
    const html = await plainOf(n);
    if (html == null) continue;
    await saveItem({ ...n, ...(await contentFields(n, html, nb.id)) });
    state.plainHtml.set(n.id, html);
    k++;
  }
  return k;
}

async function unprotectNotebook(nb) {
  if (!state.nbKeys.has(nb.id)) throw new Error(T('Sblocca prima il quaderno'));
  await flushSave();
  for (const n of allNotes()) {
    if (n.protected?.nb !== nb.id) continue;
    const html = await plainOf(n);
    const { protected: _p, ...rest } = n;
    await saveItem({ ...rest, html });
    state.plainHtml.delete(n.id);
  }
  const { protected: _p, ...rest } = state.items.get(nb.id);
  await saveItem(rest);
  state.nbKeys.delete(nb.id);
}

function nbPasswordMenu(nb) {
  const unlocked = state.nbKeys.has(nb.id);
  const askNew = (title, fn) => embeds.openDialog({
    title, help: T('Le note del quaderno vengono cifrate con questa password, in aggiunta a quella dell\'archivio. ') +
      T('Il titolo delle note resta visibile. Le note con una password propria restano protette dalla loro. ') +
      T('I sottoquaderni non ereditano la protezione. <strong>Se la dimentichi, le note non sono recuperabili.</strong>'),
    fields: [{ name: 'p1', label: T('Password del quaderno'), type: 'password' }, { name: 'p2', label: T('Ripeti password'), type: 'password' }],
    buttons: [{ label: T('Annulla') }, {
      label: T('🔒 Proteggi'), cls: 'primary', fn: async i => {
        if (i.p1.value.length < 4) throw new Error(T('Minimo 4 caratteri'));
        if (i.p1.value !== i.p2.value) throw new Error(T('Le password non coincidono'));
        await fn(i.p1.value);
      },
    }],
  });
  if (!nb.protected) {
    askNew(T("🔑 Proteggi il quaderno “{0}”", nb.name), async p => {
      const k = await protectNotebook(nb, p);
      toast(T("🔒 Quaderno protetto ({0} note cifrate con la sua password)", k), 4000);
      renderAll(); if (state.currentId) openNote(state.currentId);
    });
    return;
  }
  if (!unlocked) {
    embeds.openDialog({
      title: T("🔒 Sblocca “{0}”", nb.name),
      fields: [{ name: 'p', label: T('Password del quaderno'), type: 'password' }],
      buttons: [{ label: T('Annulla') }, {
        label: T('Sblocca'), cls: 'primary', fn: async i => {
          try { await unlockNotebook(nb.id, i.p.value); } catch { throw new Error(T('Password errata')); }
          if (state.currentId) openNote(state.currentId);
        },
      }],
    });
    return;
  }
  embeds.openDialog({
    title: T("🔓 Quaderno protetto “{0}”", nb.name),
    help: T('Il quaderno è sbloccato fino al blocco dell\'archivio.'),
    buttons: [
      { label: T('Rimuovi protezione'), cls: 'secondary danger', fn: async () => {
        if (!confirm(T("Togliere la password al quaderno \"{0}\"?", nb.name))) return false;
        await unprotectNotebook(nb); toast(T('Protezione del quaderno rimossa')); renderAll();
        if (state.currentId) openNote(state.currentId);
      } },
      { label: T('Cambia password'), fn: () => { setTimeout(() => askNew(T("🔑 Nuova password per “{0}”", nb.name), async p => {
        await protectNotebook(state.items.get(nb.id), p); toast(T('Password del quaderno cambiata')); renderAll();
      }), 0); } },
      { label: T('🔒 Blocca ora'), cls: 'primary', fn: async () => {
        await flushSave();
        state.nbKeys.delete(nb.id);
        for (const n of allNotes()) if (n.protected?.nb === nb.id) state.plainHtml.delete(n.id);
        renderAll(); if (state.currentId) openNote(state.currentId);
      } },
    ],
  });
}

/* ====================================================================================
 * Version history
 * A version = encrypted snapshot of the note BEFORE an edit (at most one every 10 minutes
 * of editing, plus the forced ones before restores and conflicts). At most 50 per note.
 * Id "r-<note>-<timestamp>": synced to Drive like notes, decrypted only when you open them.
 * ==================================================================================== */
const REV_GAP = 10 * 60_000, REV_MAX = 50;
const revTakenAt = new Map(); // note id -> when the last snapshot was taken in this session

async function maybeRevision(n, force = false) {
  if (!n || n.type !== 'note' || (!n.html && !n.protected && !n.title)) return;
  const times = state.revTimes.get(n.id) || [];
  if (times.includes(n.updatedAt)) return;
  if (!force && Date.now() - (revTakenAt.get(n.id) || 0) < REV_GAP) return;
  revTakenAt.set(n.id, Date.now());
  await saveRaw(`r-${n.id}-${n.updatedAt}`, {
    type: 'revision', noteId: n.id, ts: n.updatedAt, title: n.title || '', html: n.html || '', protected: n.protected, tags: n.tags || [],
  });
  times.push(n.updatedAt);
  state.revTimes.set(n.id, times);
  if (times.length > REV_MAX) {
    times.sort((a, b) => a - b);
    for (const t of times.splice(0, times.length - REV_MAX)) await deleteItem(`r-${n.id}-${t}`);
  }
}

async function revPlain(rev, n) {
  if (!rev.protected) return rev.html || '';
  const key = rev.protected.nb ? state.nbKeys.get(rev.protected.nb) : state.noteKeys.get(n.id);
  if (!key) return null;
  try { return (await C.decryptJSON(key, rev.protected.aad || 'note:' + n.id, rev.protected)).html; } catch { return null; }
}

async function deleteNoteExtras(noteId) {
  for (const t of state.revTimes.get(noteId) || []) await deleteItem(`r-${noteId}-${t}`);
  state.revTimes.delete(noteId);
  for (const a of [...state.items.values()]) if (a.type === 'attachment' && a.noteId === noteId) await deleteAttachment(a.id);
}

const bigDlg = document.createElement('dialog');
bigDlg.className = 'big-dlg';
document.body.append(bigDlg);
bigDlg.addEventListener('close', () => bigDlg.replaceChildren());

async function openHistory() {
  const n = state.items.get(state.currentId);
  if (!n) return;
  if (!isOpenable(n)) { toast(T('Sblocca prima la nota')); return; }
  await flushSave();
  const cur = state.items.get(n.id);
  const curHtml = await plainOf(cur);
  const times = [...(state.revTimes.get(n.id) || [])].sort((a, b) => b - a);
  const listBox = el('div', { class: 'hist-list' });
  const view = el('div', { class: 'hist-view' }, el('div', { class: 'muted' }, times.length
    ? T('Scegli una versione a sinistra per vedere cosa è cambiato.')
    : T('Ancora nessuna versione precedente. SecretClip ne salva una quando modifichi la nota (al massimo una ogni 10 minuti di modifiche).')));
  bigDlg.replaceChildren(el('div', { class: 'dlg big' },
    el('div', { class: 'big-head' }, el('h2', {}, T('🕘 Cronologia: ') + (cur.title || T('Senza titolo'))),
      el('button', { class: 'secondary', onclick: () => bigDlg.close() }, T('Chiudi'))),
    el('div', { class: 'hist-body' }, listBox, view)));
  listBox.append(el('div', { class: 'hist-item cur' }, el('b', {}, T('Versione attuale')), el('span', {}, fmtDate(cur.updatedAt))));
  for (const t of times) {
    const item = el('button', { class: 'hist-item', onclick: () => show(t, item) }, el('b', {}, fmtDate(t)), el('span', { class: 'hs' }, '…'));
    listBox.append(item);
  }
  bigDlg.showModal();
  async function show(t, item) {
    listBox.querySelectorAll('.hist-item').forEach(x => x.classList.toggle('active', x === item));
    view.replaceChildren(el('div', { class: 'muted' }, T('Decifratura…')));
    const rev = await loadRaw(`r-${n.id}-${t}`);
    if (!rev) { view.replaceChildren(el('div', { class: 'error' }, T('Versione non disponibile (forse non ancora scaricata da Drive).'))); return; }
    const html = await revPlain(rev, cur);
    if (html == null) { view.replaceChildren(el('div', { class: 'error' }, T('Versione protetta con una password diversa da quella attuale.'))); return; }
    const parts = diff(htmlToPlain(html), htmlToPlain(curHtml));
    const st = diffStats(parts);
    item.querySelector('.hs').textContent = `${rev.title || T('Senza titolo')} · −${st.added} +${st.removed}`;
    const diffBox = el('div', { class: 'diff-box' });
    diffBox.innerHTML = diffHtml(parts);
    const prev = el('div', { class: 'editor rev-preview' });
    prev.innerHTML = sanitize(html);
    const tabs = el('div', { class: 'tabs' });
    const showTab = k => { diffBox.hidden = k !== 0; prev.hidden = k !== 1; tabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === k)); };
    tabs.append(el('button', { onclick: () => showTab(0) }, T('Differenze con l\'attuale')), el('button', { onclick: () => showTab(1) }, T('Anteprima')));
    view.replaceChildren(
      el('div', { class: 'hist-meta' }, el('span', {},
        T("{0} · titolo: “{1}” · ", fmtDate(t), rev.title || T('Senza titolo')), el('del', {}, Tp(st.added, '{0} parola', '{0} parole')), T(' tolte poi, '), el('ins', {}, Tp(st.removed, '{0} parola', '{0} parole')), T(' presenti allora')),
        el('button', { class: 'primary small', onclick: () => restore(rev, html) }, T('↺ Ripristina questa versione'))),
      tabs, diffBox, prev);
    diffBox.innerHTML = diffHtml(diff(htmlToPlain(html), htmlToPlain(curHtml)));
    showTab(0);
  }
  async function restore(rev, html) {
    if (!confirm(T("Ripristinare la versione del {0}?\nLa versione attuale resta nella cronologia.", fmtDate(rev.ts)))) return;
    const now = state.items.get(n.id);
    await maybeRevision(now, true);
    await saveItem({ ...now, title: rev.title, ...(await contentFields(now, html, now.notebookId)) });
    if (state.items.get(n.id).protected) state.plainHtml.set(n.id, html);
    bigDlg.close();
    await openNote(n.id);
    toast(T('↺ Versione ripristinata'));
  }
}

/* ====================================================================================
 * Sync conflicts: the two versions side by side, choose which one to keep
 * ==================================================================================== */
let CONFLICTS = new Set();
const refreshConflicts = () => { CONFLICTS = new Set(allNotes().filter(c => c.conflictOf && !c.trashedAt && state.items.get(c.conflictOf)).map(c => c.conflictOf)); };
const hasConflict = n => CONFLICTS.has(n.id);
const conflictCopies = id => allNotes().filter(c => c.conflictOf === id && !c.trashedAt).sort((a, b) => a.updatedAt - b.updatedAt);

function renderNoteBanners(n) {
  refreshConflicts();
  const box = $('#note-banners');
  box.replaceChildren();
  if (hasConflict(n)) {
    box.append(el('div', { class: 'banner warn' },
      icon('files', 16), el('span', {}, noEmoji(T('⚠ Questa nota è stata modificata anche su un altro dispositivo prima della sincronizzazione.'))),
      el('button', { class: 'small primary', onclick: () => openConflict(n.id) }, T('Confronta e scegli'))));
  }
  if (n.remindAt && !n.trashedAt) {
    const due = n.remindAt <= Date.now() && !n.reminderDone;
    box.append(el('div', { class: 'banner ' + (n.reminderDone ? 'done' : due ? 'due' : 'info') },
      icon('alarm', 16), el('span', {}, noEmoji(n.reminderDone ? T('✅ Promemoria fatto: ') : due ? T('⏰ Promemoria scaduto: ') : T('⏰ Promemoria: ')) + fmtDate(n.remindAt) + (n.remindRepeat ? ' · ↻ ' + T(REPEATS[n.remindRepeat]).toLowerCase() : '')),
      el('button', { class: 'small', onclick: () => (n.remindRepeat && !n.reminderDone
        ? setReminder(n.id, nextOccurrence(n.remindAt, n.remindRepeat)) // recurring: "done" moves it to the next date
        : setReminder(n.id, n.remindAt, !n.reminderDone)) }, n.reminderDone ? T('Riapri') : T('✓ Fatto')),
      el('button', { class: 'small', onclick: openReminder }, T('Modifica'))));
  }
  for (const f of ext.banners || []) f(n, box);
}

async function openConflict(origId) {
  await flushSave();
  const orig = state.items.get(origId);
  const copy = conflictCopies(origId)[0];
  if (!orig || !copy) return;
  const a = await plainOf(orig).catch(() => null), b = await plainOf(copy).catch(() => null);
  if (a == null || b == null) { toast(T('Sblocca prima la nota protetta')); return; }
  const parts = diff(htmlToPlain(a), htmlToPlain(b));
  const col = (label, sub, note, html, side, keep) => {
    const d = el('div', { class: 'diff-box' });
    d.innerHTML = diffHtml(parts, side);
    return el('div', { class: 'conf-col' },
      el('div', { class: 'conf-h' }, el('b', {}, label), el('span', { class: 'muted' }, sub)),
      el('div', { class: 'conf-title' }, note.title || T('Senza titolo')), d,
      el('button', { class: 'primary', onclick: keep }, T('✓ Tieni questa')));
  };
  bigDlg.replaceChildren(el('div', { class: 'dlg big' },
    el('div', { class: 'big-head' }, el('h2', {}, T('⚠ Conflitto di sincronizzazione')),
      el('button', { class: 'secondary', onclick: () => bigDlg.close() }, T('Decidi dopo'))),
    el('p', { class: 'muted' }, T('La stessa nota è stata modificata su due dispositivi. In rosso il testo che c\'è solo nella versione sincronizzata, in verde quello che c\'è solo in quella di questo dispositivo. La versione che scarti resta nella cronologia.')),
    el('div', { class: 'conf-cols' },
      col(T('Versione sincronizzata'), T("da un altro dispositivo · {0}", fmtDate(orig.updatedAt)), orig, a, 'old', () => resolve('orig')),
      col(T('Versione di questo dispositivo'), T("non sincronizzata · {0}", fmtDate(copy.updatedAt)), copy, b, 'new', () => resolve('copy'))),
    el('div', { class: 'row end' },
      el('button', { class: 'secondary', onclick: () => resolve('both') }, T('Tieni entrambe (come due note)')),
      el('button', { class: 'primary', title: T('Unisce le modifiche dei due dispositivi; dove la stessa parte è cambiata in modo diverso tiene entrambe le versioni'),
        onclick: async () => { bigDlg.close(); await autoMerge(origId, { force: true }); } }, T('⇄ Unisci le due versioni')))));
  bigDlg.showModal();
  async function resolve(choice) {
    const o = state.items.get(origId), c = state.items.get(copy.id);
    if (choice === 'both') {
      const { conflictOf: _c, conflictAt: _a, ...rest } = c;
      await saveItem({ ...rest, title: (c.title || T('Senza titolo')) + T(' (altra versione)') });
    } else {
      if (choice === 'copy') {
        await maybeRevision(o, true);
        await saveItem({ ...o, title: c.title, tags: c.tags, ...(await contentFields(o, b, o.notebookId)) });
        if (state.items.get(origId).protected) state.plainHtml.set(origId, b);
      } else {
        // the discarded version goes into the note's history
        await saveRaw(`r-${origId}-${c.updatedAt}`, { type: 'revision', noteId: origId, ts: c.updatedAt, title: c.title || '', html: c.protected ? '' : c.html || '', protected: c.protected, tags: c.tags || [] });
        const l = state.revTimes.get(origId) || []; l.push(c.updatedAt); state.revTimes.set(origId, l);
      }
      await deleteItem(c.id);
      state.plainHtml.delete(c.id);
    }
    bigDlg.close();
    renderAll();
    await openNote(origId);
    toast(T('Conflitto risolto'));
  }
}

/**
 * Automatic merge of a conflict: three-way, by blocks, against the most recent common version in the
 * history (see merge.js). quiet: only if nothing conflicts. force: also when parts conflict (both kept).
 * Returns true if the conflict was resolved.
 */
async function autoMerge(origId, { quiet = false, force = false } = {}) {
  const o = state.items.get(origId);
  const c = conflictCopies(origId)[0];
  if (!o || !c) return false;
  if (!isOpenable(o) || !isOpenable(c)) return false;
  const a = await plainOf(o).catch(() => null), b = await plainOf(c).catch(() => null);
  if (a == null || b == null) return false;
  // base: the newest saved version older than both
  let base = null, baseTitle = null;
  const limit = Math.min(o.updatedAt, c.updatedAt);
  const times = (state.revTimes.get(origId) || []).filter(t => t <= limit).sort((x, y) => y - x);
  for (const ts of times.slice(0, 3)) {
    try {
      const rev = await loadRaw(`r-${origId}-${ts}`);
      if (!rev) continue;
      const html = await revPlain(rev, o);
      if (html == null) continue;
      base = html; baseTitle = rev.title ?? null;
      break;
    } catch { /* version not readable: try the previous one */ }
  }
  const m = mergeHtml(base, a, b);
  if (m.conflicts && !force) return false;
  if (origId === state.currentId) await flushSave();
  await maybeRevision(o, true);
  const html = sanitize(m.html);
  const tags = [...new Set([...(o.tags || []), ...(c.tags || [])])];
  const fresh = state.items.get(origId);
  await saveItem({ ...fresh, title: pick3(baseTitle, o.title || '', c.title || ''), tags, ...(await contentFields(fresh, html, fresh.notebookId)) });
  if (state.items.get(origId).protected) state.plainHtml.set(origId, html);
  // the local version stays in the history, like a discarded one
  await saveRaw(`r-${origId}-${c.updatedAt}`, { type: 'revision', noteId: origId, ts: c.updatedAt, title: c.title || '', html: c.protected ? '' : c.html || '', protected: c.protected, tags: c.tags || [] });
  const l = state.revTimes.get(origId) || []; l.push(c.updatedAt); state.revTimes.set(origId, l);
  await deleteItem(c.id);
  state.plainHtml.delete(c.id);
  if (!quiet) {
    renderAll();
    await openNote(origId);
    toast(m.conflicts ? Tp(m.conflicts, 'Versioni unite: 1 parte cambiata su entrambi i dispositivi è stata tenuta due volte', 'Versioni unite: {0} parti cambiate su entrambi i dispositivi sono state tenute due volte') : T('Versioni unite'), 6000);
  }
  return true;
}

/* ====================================================================================
 * Reminders
 * Notifications arrive while SecretClip is open (even locked or in the background).
 * With the vault locked the notification doesn't show the title: reminder times are the only
 * information kept outside the encryption (in localStorage, without titles).
 * ==================================================================================== */
async function setReminder(id, at, done = false, repeat = undefined) {
  if (id === state.currentId) await flushSave();
  const n = state.items.get(id);
  if (!n) return;
  const { remindAt: _r, reminderDone: _d, remindRepeat: oldRepeat, ...rest } = n;
  const rep = repeat === undefined ? oldRepeat : repeat; // undefined = keep the current repetition
  const saved = await saveItem(at ? { ...rest, remindAt: at, ...(rep ? { remindRepeat: rep } : {}), ...(done ? { reminderDone: true } : {}) } : rest);
  if (at && !done) unmarkNotified(id);
  if (id === state.currentId) { renderNoteBanners(saved); $('#btn-remind').classList.toggle('on', !!saved.remindAt && !saved.reminderDone); }
  renderSidebar(); renderList(); saveReminderSchedule();
}

const pad2 = x => String(x).padStart(2, '0');
const toLocalInput = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
function quickTime(kind) {
  const d = new Date();
  if (kind === 'hour') return Date.now() + 3600_000;
  if (kind === 'evening') { d.setHours(18, 0, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); return d.getTime(); }
  if (kind === 'tomorrow') { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); }
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d.getTime(); // Monday
}
/** Repetitions of a reminder: the next date after a notification. */
const REPEATS = { '': 'Mai', day: 'Ogni giorno', weekday: 'Nei giorni feriali (lun-ven)', week: 'Ogni settimana', month: 'Ogni mese', year: 'Ogni anno' };
function nextOccurrence(at, rep, after = Date.now()) {
  const d = new Date(at);
  const step = () => {
    if (rep === 'day') d.setDate(d.getDate() + 1);
    else if (rep === 'weekday') { do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6); }
    else if (rep === 'week') d.setDate(d.getDate() + 7);
    else if (rep === 'month') { const day = new Date(at).getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
    else if (rep === 'year') d.setFullYear(d.getFullYear() + 1);
  };
  let guard = 0;
  do step(); while (d.getTime() <= after && ++guard < 5000);
  return d.getTime();
}
function openReminder() {
  const n = state.items.get(state.currentId);
  if (!n) return;
  const repLabels = Object.values(REPEATS).map(l => T(l));
  const inputs = embeds.openDialog({
    title: T('⏰ Promemoria'),
    help: T('All\'ora indicata arriva una notifica (con SecretClip aperto, anche ridotto a icona o bloccato).'),
    fields: [{ name: 'at', label: T('Data e ora'), type: 'datetime-local', value: toLocalInput(n.remindAt || quickTime('tomorrow')) },
      { name: 'repeat', label: T('Ripeti'), type: 'select', options: repLabels, value: T(REPEATS[n.remindRepeat || '']) }],
    buttons: [
      { label: T('+1 ora'), fn: () => { inputs.at.value = toLocalInput(quickTime('hour')); return false; } },
      { label: T('Stasera 18:00'), fn: () => { inputs.at.value = toLocalInput(quickTime('evening')); return false; } },
      { label: T('Domani 9:00'), fn: () => { inputs.at.value = toLocalInput(quickTime('tomorrow')); return false; } },
      { label: T('Lunedì 9:00'), fn: () => { inputs.at.value = toLocalInput(quickTime('monday')); return false; } },
      ...(n.remindAt ? [{ label: T('Rimuovi'), cls: 'secondary danger', fn: () => setReminder(n.id, null) }] : []),
      { label: T('Salva'), cls: 'primary', fn: async i => {
        const at = new Date(i.at.value).getTime();
        if (!Number.isFinite(at)) throw new Error(T('Data non valida'));
        const repeat = Object.keys(REPEATS)[repLabels.indexOf(i.repeat.value)] || '';
        await askNotificationPermission();
        await setReminder(n.id, at, false, repeat);
        toast(T('⏰ Promemoria impostato per ') + fmtDate(at) + (repeat ? ' · ' + T(REPEATS[repeat]).toLowerCase() : ''));
      } },
    ],
  });
}

async function askNotificationPermission() {
  if (drive.isDesktop || !('Notification' in window)) return;
  if (Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* ignore */ } }
  if (Notification.permission === 'denied') toast(T('Le notifiche sono bloccate nel browser: il promemoria comparirà solo dentro l\'app'), 6000);
}

const notifiedMap = () => { try { return JSON.parse(localStorage.getItem(vk('sc.remNotified')) || '{}'); } catch { return {}; } };
function markNotified(id, at) { const m = notifiedMap(); m[id] = at; localStorage.setItem(vk('sc.remNotified'), JSON.stringify(m)); }
function unmarkNotified(id) { const m = notifiedMap(); delete m[id]; localStorage.setItem(vk('sc.remNotified'), JSON.stringify(m)); }
function saveReminderSchedule() {
  if (!state.key) return;
  const list = notes().filter(n => n.remindAt && !n.reminderDone).map(n => [n.id, n.remindAt]);
  localStorage.setItem(vk('sc.remSched'), JSON.stringify(list));
}

async function notify(title, body, noteId) {
  try {
    if (drive.isDesktop) { await invoke('plugin:notification|notify', { options: { title, body } }); return; }
    if ('Notification' in window && Notification.permission === 'granted') {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      if (reg) { await reg.showNotification(title, { body, tag: 'sc-' + noteId, data: { noteId }, icon: 'icons/icon-192.png', requireInteraction: true }); return; }
      const nt = new Notification(title, { body, tag: 'sc-' + noteId });
      nt.onclick = () => { window.focus(); if (state.key) openNote(noteId); nt.close(); };
    }
  } catch (ex) { console.warn('notifica non riuscita', ex); }
}

function checkReminders() {
  const now = Date.now();
  const done = notifiedMap();
  if (state.key) {
    for (const n of notes()) {
      if (!n.remindAt || n.reminderDone || n.remindAt > now || done[n.id] === n.remindAt) continue;
      markNotified(n.id, n.remindAt);
      const title = '⏰ ' + (n.title || noteTexts(n).text.slice(0, 60) || T('Promemoria'));
      notify(title, n.protected ? T('Nota protetta') : noteTexts(n).text.slice(0, 120) || 'SecretClip', n.id);
      toast(title, 8000, { label: T('Apri'), fn: () => openNote(n.id) });
      if (n.remindRepeat) setReminder(n.id, nextOccurrence(n.remindAt, n.remindRepeat)); // recurring: move on to the next date
      else if (n.id === state.currentId) renderNoteBanners(n);
      renderList();
    }
  } else {
    let sched = [];
    try { sched = JSON.parse(localStorage.getItem(vk('sc.remSched')) || '[]'); } catch { /* empty */ }
    for (const [id, at] of sched) {
      if (at > now || done[id] === at) continue;
      markNotified(id, at);
      notify(T('⏰ Promemoria SecretClip'), T('Sblocca l\'archivio per vederlo'), id);
    }
  }
}
setInterval(checkReminders, 15_000);
navigator.serviceWorker?.addEventListener?.('message', e => {
  if (e.data?.type === 'open-note' && state.key && state.items.has(e.data.noteId)) openNote(e.data.noteId);
});
$('#btn-remind').addEventListener('click', openReminder);
document.querySelector('[data-nb="__reminders"]').addEventListener('click', () => selectNb('__reminders'));

/* ====================================================================================
 * Special elements (tables, code, formulas, diagrams, encrypted text) and the "Insert" menu
 * ==================================================================================== */
const embeds = initEmbeds(editor, {
  onChange: () => scheduleSave(), toast, copy: t => secureClip.copyText(t), snapshot: () => blocks.snapshot(),
});
const features = initFeatures({
  editor, onChange: () => scheduleSave(), snapshot: () => blocks.snapshot(), undo: () => blocks.undo(), toast,
  currentNote: () => state.items.get(state.currentId), unlocked: () => !!state.key,
  showMenu: (x, y, items) => embeds.showMenu(x, y, items),
  notebookName: n => (n.notebookId && state.items.get(n.notebookId) ? nbPath(n.notebookId) : ''), fmtDate,
  moreItems: () => moreNoteItems(),
});
const vault = initVaultExtras({
  editor, embeds, toast, copy: t => secureClip.copyText(t), onChange: () => scheduleSave(), snapshot: () => blocks.snapshot(),
  pickFile, notes, readableHtml, strength: strengthScore, openNote, flushSave,
  getNote: id => state.items.get(id), getItem: id => state.items.get(id), currentNote: () => state.items.get(state.currentId),
  loadAttachment: id => loadAttachment(id), download: (bytes, name, mime) => downloadBytes(bytes, name, mime), inlineAttImages: h => inlineAttImages(h),
});
/** Extra entries of the note's "⋯" menu. */
const moreNoteItems = () => [...vault.moreItems(), ...(ext.moreItems || []).flatMap(f => f())];
$('#btn-insert').addEventListener('click', () => {
  const r = $('#btn-insert').getBoundingClientRect();
  embeds.showMenu(r.left, r.bottom + 4, [
    { label: T('▦  Tabella'), fn: () => embeds.insertTable() },
    { label: T('</>  Blocco di codice (colorato)'), fn: () => embeds.insertCode() },
    { label: T('∑  Formula matematica'), fn: () => embeds.editMath(null, false) },
    { label: T('◇  Diagramma (Mermaid)'), fn: () => embeds.editMermaid(null) },
    '-',
    { label: T('📄  PDF…'), fn: () => pickFile($('#file-pdf')) },
    { label: T('🖼  Immagine…'), fn: () => pickFile($('#file-image')) },
    { label: T('📎  Collegamento a un\'altra nota'), fn: () => noteLinks.insertTrigger() },
    '-',
    { label: T('🔏  Cifra il testo selezionato…'), fn: () => embeds.encryptSelection() },
    ...vault.insertItems(),
    ...(ext.insertItems || []).flatMap(f => f()),
  ]);
});

/* ====================================================================================
 * PDF attachments (encrypted, in 2.5 MB chunks to stay under Drive's upload limit)
 * ==================================================================================== */
const CHUNK = 2_500_000, PDF_MAX = 30 * 1024 * 1024;
let pdfMod;
const loadPdfMod = () => (pdfMod ||= import('./pdfview.js'));

async function storeAttachment(noteId, name, mime, bytes) {
  const attId = 'a-' + C.randomId();
  const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
  for (let i = 0; i < chunks; i++) {
    await saveRaw(`c-${attId}-${i}`, { type: 'attchunk', attId, i, data: C.toB64(bytes.subarray(i * CHUNK, (i + 1) * CHUNK)) });
  }
  await saveItem({ id: attId, type: 'attachment', noteId, name, mime, size: bytes.length, chunks });
  state.attCache.set(attId, bytes);
  return attId;
}
async function loadAttachment(attId) {
  if (state.attCache.has(attId)) return state.attCache.get(attId);
  const meta = state.items.get(attId);
  if (!meta) throw new Error(T('Allegato non trovato (forse eliminato o non ancora sincronizzato)'));
  const parts = [];
  for (let i = 0; i < meta.chunks; i++) {
    const c = await loadRaw(`c-${attId}-${i}`);
    if (!c) throw new Error(T('Allegato non ancora scaricato da Drive: sincronizza e riprova'));
    parts.push(C.fromB64(c.data));
  }
  const out = new Uint8Array(meta.size);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  state.attCache.set(attId, out);
  return out;
}
async function deleteAttachment(attId) {
  const meta = state.items.get(attId);
  for (let i = 0; i < (meta?.chunks || 0); i++) await deleteItem(`c-${attId}-${i}`);
  await deleteItem(attId);
  state.attCache.delete(attId);
}
/** On unlock: attachments of permanently deleted notes. */
async function gcAttachments() {
  for (const a of [...state.items.values()]) if (a.type === 'attachment' && !state.items.has(a.noteId)) await deleteAttachment(a.id);
}

const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';

function pdfBlock({ attId, name, size, pages, thumb, text }) {
  const d = document.createElement('div');
  d.className = 'pdf-att';
  d.setAttribute('data-att', attId);
  d.setAttribute('data-name', name);
  d.setAttribute('data-size', String(size));
  d.setAttribute('data-pages', String(pages || ''));
  d.setAttribute('data-ocr', (text || '').slice(0, 200000));
  d.contentEditable = 'false';
  d.innerHTML = `<img class="pdf-thumb" alt="" data-ocr=""><span class="pdf-name"></span><span class="pdf-meta"></span>`;
  if (thumb) d.querySelector('img').src = thumb; else d.querySelector('img').remove();
  d.querySelector('.pdf-name').textContent = '📄 ' + name;
  d.querySelector('.pdf-meta').textContent = (pages ? Tp(pages, '{0} pagina', '{0} pagine') + ' · ' : '') + T('{0} · clic per aprire', fmtSize(size));
  return d;
}

async function insertPdfs(files) {
  const noteId = state.currentId;
  const n = state.items.get(noteId);
  if (!n || !isOpenable(n)) return;
  for (const f of files) {
    if (f.size > PDF_MAX) { toast(T("{0}: troppo grande (max 30 MB)", f.name), 5000); continue; }
    const foot = $('#editor-foot');
    foot.textContent = T("📄 Elaborazione di {0}…", f.name);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const pdf = await loadPdfMod();
      const info = await pdf.analyze(bytes);
      const attId = await storeAttachment(noteId, f.name, 'application/pdf', bytes);
      const block = pdfBlock({ attId, name: f.name, size: bytes.length, pages: info.pages, thumb: info.thumb, text: info.texts.join('\n') });
      embeds.insertNode(block, true);
      scheduleSave();
      // pages without text (scans): background OCR
      const scanned = info.texts.map((t, i) => (t.length < 30 ? i + 1 : 0)).filter(Boolean).slice(0, 30);
      if (scanned.length) ocrPdf(noteId, attId, bytes, info.texts, scanned);
      else foot.textContent = T("📄 {0} allegato · testo indicizzato per la ricerca", f.name);
    } catch (ex) { toast(`${f.name}: ${ex.message}`, 6000); }
  }
}

async function ocrPdf(noteId, attId, bytes, texts, pages) {
  bgPending += 1; updateOcrBadge();
  try {
    const pdf = await loadPdfMod();
    const res = await pdf.ocrPages(bytes, pages, src => recognize(src), (k, tot) => {
      if (state.currentId === noteId) $('#editor-foot').textContent = T("🔤 OCR del PDF: pagina {0} di {1}…", k, tot);
    });
    const all = texts.map((t, i) => res[i + 1] || t).join('\n').slice(0, 200000);
    if (state.currentId === noteId) {
      const blk = editor.querySelector(`.pdf-att[data-att="${attId}"]`);
      if (blk) { blk.setAttribute('data-ocr', all); scheduleSave(); }
      $('#editor-foot').textContent = Tp(pages.length, '🔤 Testo del PDF riconosciuto (1 pagina)', '🔤 Testo del PDF riconosciuto ({0} pagine)');
    } else {
      const n = state.items.get(noteId);
      if (n && !n.protected) {
        const doc = new DOMParser().parseFromString(n.html || '', 'text/html');
        const blk = doc.querySelector(`.pdf-att[data-att="${attId}"]`);
        if (blk) { blk.setAttribute('data-ocr', all); await saveItem({ ...n, html: doc.body.innerHTML }); }
      }
    }
  } catch (ex) { console.warn('OCR PDF', ex); }
  finally { bgPending = Math.max(0, bgPending - 1); updateOcrBadge(); }
}

async function openPdfBlock(blk) {
  const attId = blk.getAttribute('data-att'), name = blk.getAttribute('data-name') || T('documento.pdf');
  try {
    $('#editor-foot').textContent = T('📄 Apertura PDF…');
    const bytes = await loadAttachment(attId);
    const pdf = await loadPdfMod();
    pdf.openViewer(bytes, name, { onDownload: () => downloadBytes(bytes, name, 'application/pdf') });
    $('#editor-foot').textContent = `📄 ${name}`;
  } catch (ex) { toast(ex.message, 6000); }
}

function downloadBytes(bytes, name, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
$('#file-pdf').addEventListener('change', async e => { await insertPdfs([...e.target.files]); e.target.value = ''; });

/* ====================================================================================
 * Biometric unlock (Windows Hello, fingerprint, face)
 * ==================================================================================== */
async function refreshBioUi() {
  const avail = await bio.isAvailable();
  const enrolled = !!state.meta && await bio.isEnrolled(state.meta.vaultId);
  $('#btn-bio-unlock').hidden = !(avail && enrolled);
  $('#bio-status').textContent = !avail ? T('Non disponibile su questo dispositivo/browser.')
    : enrolled ? T('✅ Attivo su questo dispositivo.') : T('Non attivo.');
  $('#bio-pass-label').hidden = !avail || enrolled;
  $('#btn-bio-enable').hidden = !avail || enrolled;
  $('#btn-bio-disable').hidden = !enrolled;
}
$('#btn-bio-unlock').addEventListener('click', async () => {
  const err = $('#unlock-error'), dial = $('#lock-dial');
  err.textContent = '';
  try {
    state.meta = await db.getMeta('vault');
    state.key = await bio.unlock(state.meta.vaultId);
  } catch (ex) { setDial(dial, 'error'); err.textContent = ex.message; return; }
  await dialSuccess(dial);
  await afterUnlock();
});
$('#btn-bio-enable').addEventListener('click', async () => {
  try {
    smsg(T('Conferma con il sensore…'));
    await bio.enroll(await db.getMeta('vault'), $('#bio-pass').value);
    $('#bio-pass').value = '';
    smsg(T('Sblocco biometrico attivato su questo dispositivo.'));
  } catch (ex) { smsg(ex.message === T('Password errata') ? T('Password dell\'archivio errata') : ex.message); }
  refreshBioUi();
});
$('#btn-bio-disable').addEventListener('click', async () => { await bio.disable(); smsg(T('Sblocco biometrico disattivato.')); refreshBioUi(); });

/* ====================================================================================
 * Sharing from Android ("Share → SecretClip"): the service worker sets the content
 * aside; after unlocking it becomes a note and is deleted.
 * ==================================================================================== */
async function processShares() {
  const list = await db.getMeta('pendingShare');
  if (!list?.length) return;
  await db.delMeta('pendingShare');
  for (const sh of list) {
    const lines = [sh.text, sh.url].filter(Boolean).join('\n').split('\n').filter(l => l.trim());
    const title = (sh.title || (lines[0] || '').slice(0, 80) || T('Condiviso')).trim();
    const html = lines.map(l => `<p>${escapeHTML(l)}</p>`).join('') || '<p><br></p>';
    const n = await createNote({ title, html, tags: [T('condiviso')] });
    if (!n) continue;
    const files = (sh.files || []).map(f => new File([f.data], f.name, { type: f.type }));
    const imgs = files.filter(f => f.type.startsWith('image/')), pdfs = files.filter(f => f.type === 'application/pdf');
    if (imgs.length) { placeCaretAtEnd(); await insertImages(imgs); }
    if (pdfs.length) { placeCaretAtEnd(); await insertPdfs(pdfs); }
    linkify(editor, { force: true });
    scheduleSave();
  }
  toast(Tp(list.length, '📥 Contenuto condiviso salvato come nota', '📥 {0} contenuti condivisi salvati come nota'), 4000);
}
function placeCaretAtEnd() {
  editor.focus();
  const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}

/* ====================================================================================
 * Import (Evernote, Joplin, Markdown, backups) and export (encrypted .zip backup, plain Markdown)
 * ==================================================================================== */
async function importFiles(files) {
  smsg(T('Lettura dei file…'));
  files = [...files];
  // notes shared as encrypted files (.scnote): ask their password, then import them like the others
  const shared = files.filter(f => /\.scnote$/i.test(f.name));
  const res = await importers.parseFiles(files.filter(f => !shared.includes(f)));
  for (const f of shared) {
    try {
      const d = await vault.readShared(f);
      if (!d) { res.skipped.push(T('{0} (annullato)', f.name)); continue; }
      res.notes.push({ key: 'scnote-' + res.notes.length, title: d.title, html: d.html, tags: d.tags || [], createdAt: d.createdAt, attachments: d.attachments || [] });
    } catch (ex) { res.skipped.push(ex.message); }
  }
  let restored = 0;
  for (const data of res.backups) restored += await importBackup(data);
  if (!res.notes.length) {
    smsg(res.backups.length ? Tp(restored, 'Backup importato: 1 elemento.', 'Backup importato: {0} elementi.') : T('Nessuna nota trovata nei file.') + (res.skipped.length ? ' ' + res.skipped.join('; ') : ''));
    return;
  }
  const nbIds = new Map();
  let fallbackNb = null;
  const ensureNb = key => {
    if (!key) return null;
    return nbIds.get(key) || null;
  };
  // notebooks (parents first)
  const pending = [...res.notebooks];
  for (let guard = 0; pending.length && guard < 20; guard++) {
    for (const nbk of [...pending]) {
      if (nbk.parentKey && !nbIds.has(nbk.parentKey) && pending.some(p => p.key === nbk.parentKey)) continue;
      const parentId = nbk.parentKey ? nbIds.get(nbk.parentKey) || null : null;
      const existing = notebooks().find(x => (x.parentId || null) === parentId && x.name === nbk.name);
      const nb = existing || await saveItem({ id: C.randomId(), type: 'notebook', name: nbk.name, parentId });
      nbIds.set(nbk.key, nb.id);
      pending.splice(pending.indexOf(nbk), 1);
    }
  }
  const idByKey = new Map(res.notes.map(n => [n.key, C.randomId()]));
  let k = 0;
  for (const src of res.notes) {
    smsg(T("Importazione {0} di {1}…", ++k, res.notes.length));
    const id = idByKey.get(src.key);
    let nbId = ensureNb(src.notebookKey);
    if (!nbId) {
      if (!fallbackNb) fallbackNb = (notebooks().find(x => x.name === T('Importate') && !x.parentId) || await saveItem({ id: C.randomId(), type: 'notebook', name: T('Importate'), parentId: null })).id;
      nbId = fallbackNb;
    }
    if (state.items.get(nbId)?.protected) nbId = fallbackNb || null;
    const doc = new DOMParser().parseFromString(src.html || '', 'text/html');
    doc.querySelectorAll('a[href^="#note-ref:"]').forEach(a => {
      const target = idByKey.get(a.getAttribute('href').slice(10));
      if (target) { a.setAttribute('href', '#note:' + target); a.className = 'note-link'; } else a.replaceWith(...a.childNodes);
    });
    for (const blk of [...doc.querySelectorAll('.pdf-att[data-att-ref]')]) {
      const att = src.attachments.find(x => x.ref === blk.getAttribute('data-att-ref'));
      if (!att) { blk.remove(); continue; }
      let info = { pages: 0, thumb: '', texts: [] };
      try { info = await (await loadPdfMod()).analyze(att.bytes); } catch { /* unreadable PDF: attachment only */ }
      const attId = await storeAttachment(id, att.name, att.mime, att.bytes);
      const nb2 = pdfBlock({ attId, name: att.name, size: att.bytes.length, pages: info.pages, thumb: info.thumb, text: info.texts.join('\n') });
      nb2.removeAttribute('contenteditable');
      blk.replaceWith(doc.importNode(nb2, true));
    }
    // audio notes shared in a .scnote: the recording becomes an attachment of the new note again
    for (const blk of [...doc.querySelectorAll('.audio-att[data-att-ref]')]) {
      const att = src.attachments.find(x => x.ref === blk.getAttribute('data-att-ref'));
      if (!att) { blk.remove(); continue; }
      blk.setAttribute('data-att', await storeAttachment(id, att.name, att.mime, att.bytes));
      blk.removeAttribute('data-att-ref');
    }
    const html = sanitize(doc.body.innerHTML);
    const note = { id, type: 'note', title: src.title || '', html, tags: src.tags || [], notebookId: nbId,
      createdAt: src.createdAt || Date.now(), importedAt: Date.now() };
    if (src.remindAt) { note.remindAt = src.remindAt; if (src.reminderDone) note.reminderDone = true; }
    await saveItem(note);
  }
  renderAll(); saveReminderSchedule();
  smsg(Tp(res.notes.length, 'Importata 1 nota', 'Importate {0} note') + (res.notebooks.length ? Tp(nbIds.size, ' e 1 quaderno', ' e {0} quaderni') : '') + '.' +
    (res.skipped.length ? T(" Non importati: {0}{1}", res.skipped.slice(0, 5).join('; '), res.skipped.length > 5 ? '…' : '') : ''));
}

async function importBackup(data) {
  if (data.app !== 'secretclip') throw new Error(T('File non valido'));
  if (data.meta?.vaultId !== state.meta.vaultId) throw new Error(T('Il backup appartiene a un archivio diverso'));
  let n = 0;
  for (const it of data.items) {
    const local = await db.getItem(it.id);
    if (!local || it.updatedAt > local.updatedAt) { await db.putItem({ ...it, dirty: true }); n++; }
  }
  await loadItems(); renderAll(); scheduleSync();
  return n;
}

async function exportEncryptedZip() {
  const stubs = (await db.getAllItems()).filter(r => r.stub);
  if (stubs.length) {
    if (!cloud.isConnected()) { smsg(T('Alcuni allegati non sono ancora scaricati: collegati a {0} per un backup completo.', cloud.label())); return; }
    let k = 0;
    for (const r of stubs) { smsg(T('Scarico gli allegati per il backup… {0}/{1}', ++k, stubs.length)); await fetchStub(r); }
  }
  const items = (await db.getAllItems()).map(({ id, iv, ct, updatedAt, deleted }) => ({ id, iv, ct, updatedAt, deleted }));
  const data = { app: 'secretclip', version: 1, exportedAt: Date.now(), meta: await db.getMeta('vault'), items };
  const bytes = await importers.zip({
    'secretclip-backup.json': new TextEncoder().encode(JSON.stringify(data)),
    'LEGGIMI.txt': new TextEncoder().encode(T('Backup CIFRATO di SecretClip.\nPer ripristinarlo: SecretClip > Impostazioni > Importa, con la stessa password dell\'archivio.\n')),
  });
  downloadBytes(bytes, `secretclip-backup-${new Date().toISOString().slice(0, 10)}.zip`, 'application/zip');
  smsg(T('Backup cifrato esportato (.zip): serve la stessa password per leggerlo.'));
}

async function exportMarkdown() {
  if (!confirm(T('L\'export in Markdown NON è cifrato: chiunque abbia il file può leggere le note.\nLe note protette ancora bloccate vengono saltate. Continuare?'))) return;
  await flushSave();
  smsg(T('Preparazione dell\'export…'));
  const safe = s => (s || T('Senza titolo')).replace(/[\\/:*?"<>|#^[\]]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || T('Senza titolo');
  const files = {};
  const paths = new Map();
  const used = new Set();
  const list = notes();
  for (const n of list) {
    const dir = n.notebookId ? nbPath(n.notebookId).split(' / ').map(safe).join('/') : '';
    let p = (dir ? dir + '/' : '') + safe(n.title || noteTexts(n).text.slice(0, 40));
    let q = p, k = 2;
    while (used.has(q.toLowerCase())) q = `${p} (${k++})`;
    used.add(q.toLowerCase());
    paths.set(n.id, q + '.md');
  }
  const rel = (from, to) => {
    const a = from.split('/').slice(0, -1), b = to.split('/');
    let i = 0;
    while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
    return '../'.repeat(a.length - i) + b.slice(i).join('/');
  };
  let skipped = 0, resN = 0;
  for (const n of list) {
    let html = await plainOf(n).catch(() => null);
    if (html == null) { skipped++; continue; }
    html = await inlineAttImages(html);
    const me = paths.get(n.id);
    const pdfs = [];
    const md = importers.htmlToMarkdown(html, {
      addImage: src => {
        const m = (src || '').match(/^data:image\/(\w+);base64,(.*)$/);
        if (!m) return null;
        const p = `_resources/img-${++resN}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
        files[p] = importers.unb64(m[2]);
        return rel(me, p);
      },
      addPdf: (attId, name) => { const p = `_resources/${++resN}-${safe(name).replace(/\.pdf$/i, '')}.pdf`; pdfs.push([attId, p]); return rel(me, p); },
      linkTo: id => (paths.has(id) ? rel(me, paths.get(id)) : null),
    });
    for (const [attId, p] of pdfs) { try { files[p] = await loadAttachment(attId); } catch { /* not available */ } }
    const fm = ['---', `title: ${importers.yamlStr(n.title || '')}`, `created: ${new Date(n.createdAt || n.updatedAt).toISOString()}`,
      `updated: ${new Date(n.updatedAt).toISOString()}`];
    if (n.tags?.length) fm.push('tags:', ...n.tags.map(t => `  - ${importers.yamlStr(t)}`));
    if (n.remindAt) fm.push(`reminder: ${new Date(n.remindAt).toISOString()}`);
    fm.push('---', '');
    files[me] = new TextEncoder().encode(fm.join('\n') + md);
  }
  const bytes = await importers.zip(files);
  downloadBytes(bytes, `secretclip-markdown-${new Date().toISOString().slice(0, 10)}.zip`, 'application/zip');
  smsg(Tp(list.length - skipped, 'Esportata 1 nota in Markdown (NON cifrato).', 'Esportate {0} note in Markdown (NON cifrato).') + (skipped ? Tp(skipped, ' 1 nota protetta bloccata saltata.', ' {0} note protette bloccate saltate.') : ''));
}
$('#btn-export').addEventListener('click', () => exportEncryptedZip().catch(ex => smsg(ex.message)));
$('#btn-export-md').addEventListener('click', () => exportMarkdown().catch(ex => smsg(ex.message)));

/* debug (only with localStorage sc.debug = 1): simulate a conflict to try the interface */
if (localStorage.getItem('sc.debug') === '1') {
  window.__sc = {
    simulateConflict: async id => {
      const n = state.items.get(id);
      await saveItem({ ...n, id: C.randomId(), conflictOf: id, conflictAt: Date.now(), title: n.title, html: (n.html || '') + T('<p>Modifica fatta sull\'altro dispositivo</p>') });
      renderAll(); if (state.currentId === id) openNote(id);
    },
  };
}

/* ---------- quick note (desktop app) ---------- */
function registerQuickKey(accel) {
  return drive.isDesktop ? invoke('set_quick_shortcut', { accel }) : Promise.resolve();
}
if (drive.isDesktop) {
  invoke('set_lang', { lang }).catch(() => {}); // native-side messages in the same language
  registerQuickKey(settings.quickKey).catch(ex => console.warn(T('Scorciatoia nota rapida:'), ex));
  window.__TAURI__.event.listen('quick-note', () => quickNote()).catch(() => {});
  // system tray: "Lock the vault" and "keep in the tray when closing"
  window.__TAURI__.event.listen('tray-lock', () => lock()).catch(() => {});
  const closeTray = () => localStorage.getItem('sc.closeTray') === '1';
  invoke('set_close_to_tray', { on: closeTray() }).catch(() => {});
  $('#close-tray').value = closeTray() ? '1' : '0';
  $('#close-tray').addEventListener('change', e => {
    localStorage.setItem('sc.closeTray', e.target.value);
    invoke('set_close_to_tray', { on: e.target.value === '1' }).catch(() => {});
  });
  // automatic updates (only in builds signed with an update key)
  let updateVersion = null;
  $('#btn-update').addEventListener('click', async () => {
    const st = $('#update-status');
    try {
      if (updateVersion) {
        if (state.key) await flushSave();
        st.textContent = T('Scarico e installo la versione {0}…', updateVersion);
        await invoke('update_install');
        return;
      }
      st.textContent = T('Controllo…');
      updateVersion = await invoke('update_check');
      if (updateVersion) { st.textContent = T('Disponibile la versione {0}.', updateVersion); $('#btn-update').textContent = T('Installa e riavvia'); }
      else st.textContent = T('SecretClip è aggiornato.');
    } catch (ex) {
      const msg = String(ex?.message || ex);
      st.textContent = msg === 'NOT_CONFIGURED' ? T('Gli aggiornamenti automatici non sono attivi in questa build: scarica la nuova versione dalla pagina delle release.') : T('Controllo non riuscito: {0}', msg);
    }
  });
}

/* ---------- interface language ---------- */
document.documentElement.lang = lang;
applyIcons(document);
translateDom(document.body);
initPanes($('#screen-app'));
$('#theme-select').value = themePref();
$('#theme-select').addEventListener('change', e => {
  try { localStorage.setItem('sc.theme', e.target.value); } catch { /* storage not available */ }
  applyTheme(); if (state.key) renderAll(); updateThemeButtons();
});
/* quick light/dark switch (sidebar and gate screens) */
function updateThemeButtons() {
  const dark = document.documentElement.dataset.theme === 'dark';
  for (const b of document.querySelectorAll('.theme-toggle')) {
    b.replaceChildren(icon(dark ? 'sun' : 'moon', 16));
    b.title = b.ariaLabel = dark ? T('Passa al tema chiaro') : T('Passa al tema scuro');
  }
}
for (const b of document.querySelectorAll('.theme-toggle')) b.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('sc.theme', next); } catch { /* storage not available */ }
  $('#theme-select').value = next;
  applyTheme(); if (state.key) renderAll(); updateThemeButtons();
});
darkMq.addEventListener('change', updateThemeButtons);
updateThemeButtons();
darkMq.addEventListener('change', () => { if (state.key) renderAll(); });
for (const slot of document.querySelectorAll('.lang-slot')) {
  const sel = el('select', { class: 'lang-select', title: 'Lingua / Language', onchange: e => setLang(e.target.value) },
    el('option', { value: 'auto' }, T('Automatica (lingua del sistema)')),
    el('option', { value: 'it' }, 'Italiano'),
    el('option', { value: 'en' }, 'English'));
  sel.value = langPref();
  slot.append(sel);
}

/* combination dial of the gate screens + show/hide password */
buildDial($('#lock-dial'));
buildDial($('#setup-dial'), { lockSize: 32 });
buildMiniDial($('.brand .logo-tile'));
function setPassVisible(on) {
  const b = $('#btn-show-pass');
  $('#unlock-pass').type = on ? 'text' : 'password';
  b.replaceChildren(icon(on ? 'eye-off' : 'eye'));
  b.title = b.ariaLabel = on ? T('Nascondi password') : T('Mostra password');
}
$('#btn-show-pass').addEventListener('click', () => {
  setPassVisible($('#unlock-pass').type === 'password');
  $('#unlock-pass').focus();
});


/* ====================================================================================
 * Extension modules (palette, tasks, home, recovery, media, sync targets…).
 * They get one `api` object with the internals they need, instead of a long list of callbacks.
 * ==================================================================================== */
const inNote = () => !!state.currentId && !$('#editor-wrap').hidden;
const extraCommands = [];
const api = {
  state, settings, $, el, T, Tp, icon, toast, fmtDate, noEmoji, escapeHTML, sanitize, editor, embeds, blocks, features, vault, C, db,
  notes, allNotes, notebooks, allTags, savedSearches, templates, readableHtml, noteTexts, plainOf, isOpenable, contentFields,
  saveItem, deleteItem, saveRaw, loadRaw, openNote, createNote, newNote, quickNote, closeEditor, deleteNote, setNoteHtml,
  selectNb, applySearch, renderAll, renderList, renderSidebar, nbPath, nbFlat, nbSubtree, flushSave, scheduleSave, lock,
  doSync: () => doSync(), scheduleSync: () => scheduleSync(), storeAttachment, loadAttachment, deleteAttachment, insertPdfs, insertImages, downloadBytes, pickFile, openExternal,
  recognize, editorHTML, recentIds, inNote, show, invoke: (c, a) => invoke(c, a), isDesktop: drive.isDesktop, IS_MAC,
  query: () => state.query,
  editorWrapHidden: () => $('#editor-wrap').hidden,
  setListCount: txt => { $('#list-count').textContent = txt; },
  currentNote: () => state.items.get(state.currentId),
  addCommands: list => extraCommands.push(...list),
  addMoreItems: f => (ext.moreItems ||= []).push(f),
  addBanner: f => (ext.banners ||= []).push(f),
  onLock: f => (ext.onLock ||= []).push(f),
  onUnlock: f => (ext.onUnlock ||= []).push(f),
  onChange: f => (ext.onChange ||= []).push(f),
  addInsertItems: f => (ext.insertItems ||= []).push(f),
  settingsBox: () => $('#dlg-settings form'),
  afterUnlock: () => afterUnlock(), smsg: t => smsg(t), ext, db, syncSpaces: o => syncSpaces(o), reload: async () => { await loadItems(); renderAll(); }, copy: t => secureClip.copyText(t), renderExtras: () => { for (const f of ext.onNoteRender || []) f(); }, restoreFrom: p => restoreFrom(p), cloud, filestore, updateSyncStatus: t => updateSyncStatus(t), indexImages: (id, imgs) => indexImages(id, imgs), selectedImage: () => selectedImg, moveNote, nbColor, inlineAttImages, showAttImages, purgeNote, renderNoteBanners, conflictCopies,
  commands: () => [
    { label: 'Nuova nota', icon: 'plus', keys: 'Ctrl+Alt+N', run: () => newNote(), alias: 'new note crea' },
    { label: 'Nuova nota da un modello…', icon: 'files', run: () => openNewMenu(), alias: 'template' },
    { label: 'Nuovo quaderno', icon: 'folder', run: () => addNb(), alias: 'notebook' },
    { label: 'Vai a: Tutte le note', icon: 'notes', run: () => { applySearch(''); selectNb('__all'); } },
    { label: 'Vai a: Attività', icon: 'list-todo', run: () => selectNb('__tasks'), alias: 'todo tasks' },
    { label: 'Vai a: Promemoria', icon: 'alarm', run: () => selectNb('__reminders'), alias: 'reminders' },
    { label: 'Vai a: Cestino', icon: 'trash', run: () => selectNb('__trash'), alias: 'trash' },
    { label: 'Cerca nelle note', icon: 'search', run: () => $('#search').focus(), alias: 'search' },
    { label: 'Sincronizza ora', icon: 'sync', run: () => $('#btn-sync').click(), alias: 'sync' },
    { label: 'Impostazioni', icon: 'settings', run: () => $('#btn-settings').click(), alias: 'settings options' },
    { label: 'Cambia tema chiaro / scuro', icon: 'moon', run: () => $('#btn-theme').click(), alias: 'theme dark light' },
    { label: 'Blocca l\'archivio', icon: 'lock', run: () => lock(), alias: 'lock' },
    { label: 'Modalità concentrazione', icon: 'maximize', keys: 'Ctrl+Shift+F', run: () => $('#btn-focus').click(), alias: 'focus zen' },
    { label: 'Cerca e sostituisci nella nota', icon: 'replace', keys: 'Ctrl+H', run: () => features.openFind(true), when: inNote, alias: 'find replace' },
    { label: 'Stampa / salva in PDF', icon: 'printer', keys: 'Ctrl+P', run: () => features.printNote(), when: inNote, alias: 'print pdf' },
    { label: 'Cronologia delle versioni', icon: 'history', run: () => openHistory(), when: inNote, alias: 'history versions' },
    { label: 'Promemoria per questa nota', icon: 'alarm', run: () => openReminder(), when: inNote, alias: 'reminder' },
    { label: 'Fissa / sblocca in cima', icon: 'pin', run: () => $('#btn-pin').click(), when: inNote, alias: 'pin' },
    { label: 'Inserisci tabella', icon: 'table', run: () => embeds.insertTable(), when: inNote, alias: 'table' },
    { label: 'Inserisci blocco di codice', icon: 'code', run: () => embeds.insertCode(), when: inNote, alias: 'code' },
    { label: 'Inserisci formula', icon: 'sigma', run: () => embeds.editMath(null, false), when: inNote, alias: 'math latex' },
    { label: 'Inserisci diagramma (Mermaid)', icon: 'workflow', run: () => embeds.editMermaid(null), when: inNote, alias: 'diagram' },
    { label: 'Inserisci immagine…', icon: 'image', run: () => pickFile($('#file-image')), when: inNote, alias: 'image' },
    { label: 'Inserisci PDF…', icon: 'file-text', run: () => pickFile($('#file-pdf')), when: inNote, alias: 'pdf' },
    { label: 'Genera una password', icon: 'dices', run: () => vault.openGenerator(), when: inNote, alias: 'password generator' },
    { label: 'Controllo password', icon: 'shield-check', run: () => vault.passwordCheck(), alias: 'password check' },
    { label: 'Condividi come file cifrato', icon: 'share', run: () => vault.shareNote(), when: inNote, alias: 'share scnote' },
    { label: 'Backup cifrato (.zip)', icon: 'download', run: () => exportEncryptedZip().catch(ex => toast(ex.message, 5000)), alias: 'backup export' },
    { label: 'Importa…', icon: 'upload', run: () => pickFile($('#file-import')), alias: 'import' },
    ...extraCommands,
  ],
};
ext.palette = initPalette(api);
ext.tasks = initTasks(api);
ext.recovery = initRecovery(api);
ext.vaults = initVaults(api);
ext.views = initViews(api);
ext.media = initMedia(api);
ext.targets = initTargets(api);
ext.audio = initAudio(api);
ext.webclip = initWebClip(api);
ext.spaces = initSpaces(api);

init();
