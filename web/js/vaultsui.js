// SecretClip — several vaults (vaults.js) and vault files (.secretclip).
//
//   • Lock and first-run screens: a "vault: <name> ▾" button opens the list of the vaults on this device:
//     switch, create a new one, open a vault file, rename, remove from this device.
//   • A vault can be linked to a vault file (.secretclip). The file holds exactly what a backup holds (the
//     vault header + every encrypted record, never a key or a password) and is kept up to date: after every
//     change (a few seconds later), at unlock and at lock. If the file was changed elsewhere (another computer,
//     a USB stick, a synced folder) the most recent version of each record wins, both ways.
//     Desktop app: any folder (native dialogs). Browser: Chrome/Edge (File System Access); elsewhere a vault
//     file can be opened but not written back.
// Switching vault reloads the page: nothing decrypted survives the switch.

import * as V from './vaults.js';
import { makeDb } from './db.js';

const tauri = globalThis.__TAURI__;
const isDesktop = !!tauri?.core?.invoke;
const invoke = (c, a) => tauri.core.invoke(c, a);
const canPickFiles = () => isDesktop || ('showSaveFilePicker' in window && 'showOpenFilePicker' in window);
const strip = ({ id, iv, ct, updatedAt, deleted }) => ({ id, iv, ct, updatedAt, deleted: !!deleted });

/* ---------- browser file handles, kept between sessions (per vault) ---------- */
function handles(mode, fn) {
  return new Promise((res, rej) => {
    const rq = indexedDB.open('secretclip-vf', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('h');
    rq.onsuccess = () => {
      const tx = rq.result.transaction('h', mode);
      const r = fn(tx.objectStore('h'));
      tx.oncomplete = () => { rq.result.close(); res(r?.result); };
      tx.onerror = () => { rq.result.close(); rej(tx.error); };
    };
    rq.onerror = () => rej(rq.error);
  });
}
const getHandle = id => handles('readonly', s => s.get(id));
const putHandle = (id, h) => handles('readwrite', s => s.put(h, id));
const delHandle = id => handles('readwrite', s => s.delete(id)).catch(() => {});

const withExt = n => (/\.secretclip$/i.test(n) ? n : n + V.FILE_EXT);
const pickerTypes = T => [{ description: T('Archivio SecretClip'), accept: { 'application/octet-stream': [V.FILE_EXT] } }];

export function initVaults(api) {
  const { el, $, T, icon, toast, embeds, state, db } = api;
  const MAIN_LABEL = T('Archivio principale');
  const cur = V.current();
  const nameOf = v => V.displayName(v, MAIN_LABEL);

  /* ================================================================================
   * Vault file I/O
   * ================================================================================ */
  /** Ask where to save a new vault file. Returns the "file" field of the vault entry, or null. */
  async function chooseSaveTarget(vaultId, suggested) {
    const name = withExt(V.folderName(suggested));
    if (isDesktop) {
      const p = await invoke('plugin:dialog|save', { options: { defaultPath: name, title: T('Salva l\'archivio come file'), filters: [{ name: 'SecretClip', extensions: ['secretclip'] }] } });
      if (typeof p !== 'string' || !p) return null;
      const path = withExt(p);
      return { name: path.split(/[\\/]/).pop(), path };
    }
    const h = await window.showSaveFilePicker({ suggestedName: name, types: pickerTypes(T) });
    await putHandle(vaultId, h);
    return { name: h.name };
  }
  /** Ask which vault file to open. Returns { file, text, handle } or null. */
  async function chooseOpenTarget() {
    if (isDesktop) {
      const p = await invoke('plugin:dialog|open', { options: { multiple: false, directory: false, title: T('Apri un file archivio'), filters: [{ name: 'SecretClip', extensions: ['secretclip'] }] } });
      if (typeof p !== 'string' || !p) return null;
      const text = await invoke('folder_op', { op: 'vault-read', dir: p });
      if (text == null) throw new Error(T('File non trovato'));
      return { file: { name: p.split(/[\\/]/).pop(), path: p }, text };
    }
    if ('showOpenFilePicker' in window) {
      const [h] = await window.showOpenFilePicker({ multiple: false, types: pickerTypes(T) });
      return { file: { name: h.name }, text: await (await h.getFile()).text(), handle: h };
    }
    // other browsers: read-only (the vault is imported, but changes are not written back to the file)
    const f = await new Promise(res => {
      const inp = Object.assign(document.createElement('input'), { type: 'file', accept: V.FILE_EXT });
      inp.addEventListener('change', () => res(inp.files[0] || null), { once: true });
      inp.click();
    });
    return f ? { file: null, text: await f.text(), readOnlyName: f.name } : null;
  }
  async function readLinked(v, interactive = false) {
    if (isDesktop) return invoke('folder_op', { op: 'vault-read', dir: v.file.path });
    const h = await getHandle(v.id);
    if (!h) throw new Error(T('Ricollega il file dell\'archivio (Impostazioni → Archivio)'));
    let perm = await h.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && interactive) perm = await h.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') throw new Error('FILE_PERMISSION');
    const f = await h.getFile();
    return f.size ? f.text() : null;
  }
  async function writeLinked(v, text) {
    if (isDesktop) return invoke('folder_op', { op: 'vault-write', dir: v.file.path, text });
    const h = await getHandle(v.id);
    const w = await h.createWritable();
    await w.write(text); await w.close();
  }
  function parseVaultFile(text) {
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (data?.app !== 'secretclip' || !data.meta?.vaultId || !Array.isArray(data.items)) throw new Error(T('Il file non è un archivio SecretClip'));
    return data;
  }
  const fileText = async () => JSON.stringify({
    app: 'secretclip', kind: 'vault-file', version: 1, savedAt: Date.now(),
    meta: await db.getMeta('vault'),
    items: (await db.getAllItems()).filter(r => !r.stub).map(strip), // attachments not downloaded from the cloud stay there
  });

  /* ---------- keep the linked file and the local copy in step ---------- */
  let busy = false, again = false, timer = null, lastSaved = 0, lastError = '';
  /**
   * Merge the file into the local copy (newer record wins) and write the result back if anything here is newer.
   * interactive: may ask the browser for permission (needs a click).
   */
  async function fileSync({ interactive = false } = {}) {
    const v = V.current();
    if (!v.file) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      const meta = await db.getMeta('vault');
      if (!meta) return;
      const text = await readLinked(v, interactive);
      const remote = text ? parseVaultFile(text) : null;
      if (remote && remote.meta.vaultId !== meta.vaultId) throw new Error(T('Il file {0} contiene un archivio diverso: non lo sovrascrivo.', v.file.name));
      let pulled = 0, needWrite = !remote;
      if (remote) {
        const local = new Map((await db.getAllItems()).map(r => [r.id, r]));
        const fresh = [];
        for (const r of remote.items) {
          const l = local.get(r.id);
          if (!l || l.stub || r.updatedAt > l.updatedAt) fresh.push({ ...strip(r), dirty: true }); // dirty: the cloud (if any) gets it too
          local.delete(r.id);
          if (l && !l.stub && l.updatedAt > r.updatedAt) needWrite = true;
        }
        if ([...local.values()].some(r => !r.stub)) needWrite = true; // records the file does not have yet
        if (fresh.length) { await db.putItems(fresh); pulled = fresh.length; }
        if ((remote.meta.updatedAt || 0) > (meta.updatedAt || 0)) { await db.setMeta('vault', remote.meta); state.meta = remote.meta; }
        else if ((meta.updatedAt || 0) > (remote.meta.updatedAt || 0)) needWrite = true;
      }
      if (needWrite) await writeLinked(v, await fileText());
      lastSaved = Date.now(); lastError = '';
      if (pulled && state.key) await api.reload();
    } catch (ex) {
      lastError = ex.message === 'FILE_PERMISSION' ? T('Consenti l\'accesso al file: clicca qui') : ex.message;
      console.warn('vault file', ex);
    } finally {
      busy = false;
      renderFileCard();
      if (again) { again = false; schedule(); }
    }
  }
  function schedule() {
    if (!V.current().file) return;
    clearTimeout(timer);
    timer = setTimeout(() => fileSync(), 2500);
  }

  /* ================================================================================
   * Vault list dialog (lock and first-run screens, and from inside the app)
   * ================================================================================ */
  const dlg = el('dialog', { class: 'vaults-dlg' });
  document.body.append(dlg);
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

  async function openList() {
    const rows = await Promise.all(V.list().map(async v => {
      const here = v.id === cur.id;
      const has = here ? !!(await db.getMeta('vault')) : await V.hasData(v);
      const where = [v.file ? '💾 ' + v.file.name : '', v.folder ? T('cartella cloud «{0}»', v.folder) : ''].filter(Boolean).join(' · ');
      return el('button', { type: 'button', class: 'vault-row' + (here ? ' current' : ''), onclick: () => (here ? dlg.close() : switchTo(v.id)) },
        icon(here ? 'lock-open' : 'lock', 18),
        el('span', { class: 'vault-row-main' }, el('b', {}, nameOf(v)),
          el('small', {}, [has ? '' : T('vuoto: da creare o ripristinare'), where].filter(Boolean).join(' · ') || T('su questo dispositivo'))),
        here ? el('span', { class: 'vault-row-tag' }, T('in uso')) : null);
    }));
    dlg.replaceChildren(el('form', { method: 'dialog', class: 'dlg' },
      el('h2', {}, T('Archivi')),
      el('p', { class: 'muted small-text' }, T('Ogni archivio ha la sua password, le sue note e la sua sincronizzazione. I nomi degli archivi sono visibili su questo dispositivo, il contenuto no.')),
      el('div', { class: 'vault-rows' }, ...rows),
      el('div', { class: 'row vault-actions' },
        el('button', { type: 'button', class: 'secondary', onclick: () => newVaultDialog() }, '+ ' + T('Nuovo archivio')),
        el('button', { type: 'button', class: 'secondary', onclick: () => openVaultFile().catch(ex => { if (ex.name !== 'AbortError') toast(ex.message, 6000); }) }, T('Apri file archivio…'))),
      el('details', { class: 'vault-manage' }, el('summary', {}, T('Questo archivio: «{0}»', nameOf(cur))),
        el('div', { class: 'row' },
          el('button', { type: 'button', class: 'secondary small', onclick: () => renameDialog() }, T('Rinomina')),
          el('button', { type: 'button', class: 'secondary small danger', onclick: () => removeHere() }, T('Rimuovi da questo dispositivo')))),
      el('div', { class: 'row end' }, el('button', { value: 'close', class: 'primary' }, T('Chiudi')))));
    if (!dlg.open) dlg.showModal();
  }

  async function switchTo(id) {
    if (state.key) await api.lock();
    await fileSync().catch(() => {});
    V.select(id);
    location.reload();
  }

  function newVaultDialog() {
    dlg.close();
    const KIND_DEVICE = T('Su questo dispositivo (con sincronizzazione nel cloud facoltativa)');
    const KIND_FILE = T('In un file .secretclip (da copiare, portare o tenere in una cartella sincronizzata)');
    const inputs = embeds.openDialog({
      title: T('Nuovo archivio'),
      help: T('Dopo la creazione sceglierai la sua password. Con la sincronizzazione nel cloud ogni archivio usa una sua <b>sottocartella</b>: per aprirne uno già esistente su un altro dispositivo, crea qui un archivio con la stessa cartella e usa «Ripristina».'),
      fields: [
        { name: 'name', label: T('Nome'), placeholder: T('es. Lavoro, Famiglia') },
        { name: 'folder', label: T('Cartella nel cloud'), placeholder: T('uguale al nome') },
        ...(canPickFiles() ? [{ name: 'kind', label: T('Dove'), type: 'select', options: [KIND_DEVICE, KIND_FILE] }] : []),
      ],
      buttons: [
        { label: T('Annulla') },
        { label: T('Crea'), cls: 'primary', fn: async i => {
          const name = i.name.value.trim();
          if (!name) throw new Error(T('Scrivi un nome'));
          if (V.list().some(v => nameOf(v).toLowerCase() === name.toLowerCase())) throw new Error(T('Esiste già un archivio con questo nome'));
          const v = V.create(name, { folder: i.folder.value.trim() || null });
          try {
            if (i.kind?.value === KIND_FILE) {
              const file = await chooseSaveTarget(v.id, name);
              if (!file) { await V.removeLocal(v.id); return false; }
              V.setFile(v.id, file);
            }
          } catch (ex) { await V.removeLocal(v.id); if (ex.name === 'AbortError') return false; throw ex; }
          await switchTo(v.id);
        } },
      ],
    });
    inputs.name.addEventListener('input', () => { inputs.folder.placeholder = inputs.name.value.trim() ? V.folderName(inputs.name.value) : T('uguale al nome'); });
  }

  /** Open a vault file: it becomes a vault of this device, linked to that file. */
  async function openVaultFile() {
    const pick = await chooseOpenTarget();
    if (!pick) return;
    const data = parseVaultFile(pick.text);
    const same = pick.file?.path && V.list().find(v => v.file?.path === pick.file.path);
    if (same) return switchTo(same.id);
    const base = (pick.file?.name || pick.readOnlyName || 'SecretClip').replace(/\.secretclip$/i, '');
    let name = base;
    for (let k = 2; V.list().some(v => nameOf(v).toLowerCase() === name.toLowerCase()); k++) name = `${base} ${k}`;
    const v = V.create(name);
    try {
      if (pick.file) V.setFile(v.id, pick.file);
      if (pick.handle) await putHandle(v.id, pick.handle);
      const d = makeDb(v.db);
      await d.putItems(data.items.map(r => ({ ...strip(r), dirty: true })));
      await d.setMeta('vault', data.meta);
    } catch (ex) { await V.removeLocal(v.id); throw ex; }
    if (!pick.file) toast(T('Archivio aperto. Questo browser non può salvare sul file: le modifiche restano su questo dispositivo.'), 7000);
    await switchTo(v.id);
  }

  function renameDialog() {
    dlg.close();
    embeds.openDialog({
      title: T('Rinomina l\'archivio'),
      help: T('Il nome serve solo su questo dispositivo: la cartella nel cloud e il file non cambiano.'),
      fields: [{ name: 'name', label: T('Nome'), value: cur.name || '' }],
      buttons: [{ label: T('Annulla') }, { label: T('Salva'), cls: 'primary', fn: i => {
        const name = i.name.value.trim();
        if (!name) throw new Error(T('Scrivi un nome'));
        V.rename(cur.id, name);
        location.reload();
      } }],
    });
  }

  async function removeHere() {
    const where = [cur.file ? T('il file {0}', cur.file.name) : '', api.settings.driveLinked ? T('la copia nel cloud') : ''].filter(Boolean).join(T(' e '));
    const msg = T('Rimuovere «{0}» da questo dispositivo? Le note locali vengono cancellate.', nameOf(cur)) + '\n\n' +
      (where ? T('Restano {0}: potrai riaprirlo da lì.', where) : T('⚠ Non c\'è un file né una copia nel cloud: senza un backup le note sono perse per sempre.'));
    if (!confirm(msg)) return;
    if (state.key) await api.lock();
    await delHandle(cur.id);
    await V.removeLocal(cur.id);
    location.reload();
  }

  /* ---------- the "vault ▾" button on the lock and first-run screens ---------- */
  for (const scr of ['#screen-lock', '#screen-setup']) {
    const wrap = $(scr + ' .vault-wrap');
    if (!wrap) continue;
    wrap.prepend(el('button', { type: 'button', class: 'vault-ghost vault-switch', title: T('Archivi'), onclick: () => openList() },
      icon('hard-drive', 15), el('span', {}, nameOf(cur)), icon('chevron-down', 14)));
  }
  // a new, still empty vault: say which one is being created
  if (!cur || cur.id !== V.MAIN) {
    const h = $('#screen-setup .vault-head h1');
    if (h) h.textContent = T('Crea l\'archivio «{0}»', nameOf(cur));
  }

  /* ---------- inside the app ---------- */
  const brand = $('.sidebar .brand-text b');
  if (brand && cur.id !== V.MAIN) brand.textContent = nameOf(cur);
  if (brand) brand.title = T('Archivio: {0}', nameOf(cur));

  const fileCard = el('button', { type: 'button', class: 'vault-file-card', hidden: true, onclick: () => fileSync({ interactive: true }) });
  $('#btn-sync').before(fileCard);
  function renderFileCard() {
    const v = V.current();
    fileCard.hidden = !v.file || !state.key;
    if (fileCard.hidden) return;
    const when = lastSaved ? new Date(lastSaved).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    fileCard.replaceChildren(icon('download', 16), el('span', { class: 'sync-text' }, el('b', {}, v.file.name),
      el('span', { class: 'sync-status' + (lastError ? ' err' : '') }, lastError || (when ? T('Salvato alle {0}', when) : T('Da salvare')))));
    fileCard.title = lastError || T('Salva ora sul file');
  }

  // settings: this vault
  const form = api.settingsBox();
  const fileInfo = el('p', { class: 'muted small-text' });
  const fs = el('fieldset', { class: 'fs-vault' },
    el('legend', {}, T('Archivio')),
    el('p', { class: 'muted small-text' }, T('In uso: «{0}»', nameOf(cur)) + (cur.folder ? ' · ' + T('cartella cloud «{0}»', cur.folder) : '')),
    fileInfo,
    el('div', { class: 'row' },
      el('button', { type: 'button', class: 'secondary', id: 'btn-vault-file' }, ''),
      el('button', { type: 'button', class: 'secondary', id: 'btn-vault-unlink', onclick: () => unlinkFile() }, T('Scollega il file')),
      el('button', { type: 'button', class: 'secondary', onclick: () => { $('#dlg-settings').close(); api.lock().then(openList); } }, T('Cambia archivio…'))));
  form.querySelector('fieldset')?.before(fs);
  const btnFile = fs.querySelector('#btn-vault-file');
  function refreshSettings() {
    const v = V.current();
    fileInfo.textContent = v.file ? T('Salvato anche nel file {0}{1}', v.file.name, v.file.path ? ' (' + v.file.path + ')' : '')
      : canPickFiles() ? T('Puoi tenere questo archivio anche in un file .secretclip, aggiornato a ogni modifica.') : T('Il salvataggio su file richiede l\'app desktop o Chrome/Edge.');
    btnFile.textContent = v.file ? T('Salva ora') : T('Salva anche in un file…');
    btnFile.hidden = !canPickFiles();
    fs.querySelector('#btn-vault-unlink').hidden = !v.file;
  }
  btnFile.addEventListener('click', async () => {
    try {
      if (V.current().file) { await fileSync({ interactive: true }); toast(lastError || T('Archivio salvato sul file'), 3000); return; }
      const file = await chooseSaveTarget(cur.id, nameOf(cur));
      if (!file) return;
      if (!isDesktop) { const h = await getHandle(cur.id); const t = await h.getFile(); if (t.size) throw new Error(T('Scegli un file nuovo: quello esistente verrebbe sovrascritto')); }
      V.setFile(cur.id, file);
      Object.assign(cur, { file });
      await fileSync({ interactive: true });
      refreshSettings();
      toast(T('Archivio salvato in {0}: da ora il file si aggiorna a ogni modifica.', file.name), 5000);
    } catch (ex) { if (ex.name !== 'AbortError') toast(ex.message, 6000); }
  });
  async function unlinkFile() {
    if (!confirm(T('Scollegare il file? Il file resta dov\'è ma non verrà più aggiornato.'))) return;
    V.setFile(cur.id, null);
    delete cur.file;
    await delHandle(cur.id);
    refreshSettings(); renderFileCard();
  }
  $('#btn-settings').addEventListener('click', refreshSettings);

  // a quick permission request while the unlock click is still a user gesture (browser only)
  $('#form-unlock')?.addEventListener('submit', () => {
    if (isDesktop || !cur.file) return;
    getHandle(cur.id).then(h => h?.queryPermission({ mode: 'readwrite' }).then(p => (p === 'granted' ? p : h.requestPermission({ mode: 'readwrite' })))).catch(() => {});
  }, true);

  api.onUnlock(async () => { renderFileCard(); await fileSync(); });
  api.onChange(() => schedule());
  api.onLock(() => { clearTimeout(timer); fileSync().catch(() => {}); renderFileCard(); });
  window.addEventListener('beforeunload', () => { if (timer) { clearTimeout(timer); fileSync(); } });

  api.addCommands([
    { label: 'Archivi…', icon: 'hard-drive', run: () => openList(), alias: 'vault vaults archivio switch' },
    { label: 'Nuovo archivio…', icon: 'plus', run: () => newVaultDialog(), alias: 'new vault' },
  ]);

  return { openList, fileSync, current: () => V.current() };
}
