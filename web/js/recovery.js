// SecretClip — safety nets around the password:
//   • Recovery kit: a printable recovery code (+ QR) that can set a new password if the old one is forgotten.
//   • Decoy vault: a second password that opens a harmless vault (for when someone forces you to unlock).
//   • Self-destructing notes: a note that erases itself (on every device) at a chosen time.
// The cryptography is in crypto.js (addRecovery / recoverVault / createDecoy / unlockAny).

import { t as T, tp as Tp, locale } from './i18n.js';
import { icon } from './icons.js';
import { readQr } from './vault-extras.js';
import { vk } from './vaults.js';

let qrMod;
const loadQrGen = () => (qrMod ||= import('../vendor/qrcode/qrcode.mjs').then(m => m.default));

/** QR code of a text as an <svg> element (error correction M). */
export async function qrSvg(text, cell = 4) {
  const qrcode = await loadQrGen();
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const box = document.createElement('div');
  box.innerHTML = qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true }); // markup generated locally by the library
  const svg = box.querySelector('svg');
  svg.setAttribute('class', 'qr-svg');
  return svg;
}

export function initRecovery(api) {
  const { el, state, C, db, toast, embeds, $ } = api;
  const fmtDay = ts => new Date(ts).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });

  /* ================================================================================
   * Settings: recovery kit + decoy vault (inserted before the biometric section)
   * ================================================================================ */
  const form = api.settingsBox();
  const bioFs = [...form.querySelectorAll('fieldset')].find(f => f.querySelector('#btn-bio-enable'));
  const recStatus = el('p', { class: 'muted small-text' });
  const recPass = el('input', { type: 'password', autocomplete: 'current-password' });
  const recFs = el('fieldset', { class: 'fs-recovery' },
    el('legend', {}, T('Kit di recupero')),
    el('p', { class: 'muted small-text' }, T('Un codice da stampare e conservare in un posto sicuro (non nel computer): se dimentichi la password, permette di sceglierne una nuova. Senza password e senza codice le note non sono recuperabili da nessuno.')),
    recStatus,
    el('label', {}, T('Password dell\'archivio'), recPass),
    el('div', { class: 'row' },
      el('button', { type: 'button', class: 'secondary', id: 'btn-rec-create', onclick: () => createKit() }, T('Crea il kit di recupero')),
      el('button', { type: 'button', class: 'secondary danger', id: 'btn-rec-remove', onclick: () => removeKit() }, T('Disattiva'))));
  const dcStatus = el('p', { class: 'muted small-text' });
  const dcMain = el('input', { type: 'password', autocomplete: 'current-password' });
  const dcPass = el('input', { type: 'password', autocomplete: 'new-password' });
  const dcPass2 = el('input', { type: 'password', autocomplete: 'new-password' });
  const dcFs = el('fieldset', { class: 'fs-decoy' },
    el('legend', {}, T('Archivio esca (password sotto costrizione)')),
    el('p', { class: 'muted small-text' }, T('Una seconda password apre un archivio diverso e innocuo, con le sue note. Se qualcuno ti obbliga a sbloccare SecretClip davanti a lui, usa quella: le note vere restano invisibili e l\'app non mostra che esistono. Protegge da chi guarda lo schermo, non da un\'analisi tecnica dei file.')),
    dcStatus,
    el('label', {}, T('Password vera dell\'archivio'), dcMain),
    el('label', { class: 'dc-new' }, T('Password esca'), dcPass),
    el('label', { class: 'dc-new' }, T('Ripeti la password esca'), dcPass2),
    el('div', { class: 'row' },
      el('button', { type: 'button', class: 'secondary', id: 'btn-decoy-create', onclick: () => createDecoy() }, T('Crea l\'archivio esca')),
      el('button', { type: 'button', class: 'secondary danger', id: 'btn-decoy-remove', onclick: () => removeDecoy() }, T('Elimina l\'archivio esca'))));
  bioFs.before(recFs, dcFs);

  async function refreshSettings() {
    const meta = await db.getMeta('vault');
    const rec = meta?.recovery;
    recStatus.textContent = rec ? T('✅ Kit creato il {0}. Crearne uno nuovo annulla il codice precedente.', fmtDay(rec.createdAt)) : T('Non ancora creato.');
    $('#btn-rec-remove').hidden = !rec;
    $('#btn-rec-create').textContent = rec ? T('Crea un nuovo kit') : T('Crea il kit di recupero');
    // inside the decoy vault this section always looks "not configured"
    const dc = !state.decoy && meta?.decoy;
    dcStatus.textContent = dc ? T('✅ Attivo dal {0}. Per riempirlo di note credibili, blocca e sblocca con la password esca.', fmtDay(dc.createdAt)) : T('Non configurato.');
    for (const l of dcFs.querySelectorAll('.dc-new')) l.hidden = !!dc;
    $('#btn-decoy-create').hidden = !!dc;
    $('#btn-decoy-remove').hidden = !dc;
    refreshNudge();
  }
  $('#btn-settings').addEventListener('click', () => { refreshSettings(); });

  async function saveMeta(meta) {
    await db.setMeta('vault', meta);
    state.meta = meta;
    api.scheduleSync();
  }

  async function createKit() {
    try {
      if (!recPass.value) throw new Error(T('Scrivi la password dell\'archivio'));
      api.smsg(T('Creazione del kit…'));
      const { meta, code } = await C.addRecovery(await db.getMeta('vault'), recPass.value);
      await saveMeta(meta);
      recPass.value = '';
      api.smsg('');
      await refreshSettings();
      showKit(code, meta);
    } catch (ex) { api.smsg(ex.message === T('Password errata') ? T('Password dell\'archivio errata') : ex.message); }
  }
  async function removeKit() {
    try {
      if (!recPass.value) throw new Error(T('Scrivi la password dell\'archivio'));
      if (!confirm(T('Disattivare il kit di recupero? Il codice stampato non funzionerà più.'))) return;
      await saveMeta(await C.removeRecovery(await db.getMeta('vault'), recPass.value));
      recPass.value = '';
      api.smsg(T('Kit di recupero disattivato.'));
      refreshSettings();
    } catch (ex) { api.smsg(ex.message === T('Password errata') ? T('Password dell\'archivio errata') : ex.message); }
  }

  /** Show the new code once, with QR, print and download. */
  async function showKit(code, meta) {
    const qr = await qrSvg('SCREC:' + code);
    let printed = false;
    embeds.openDialog({
      title: T('🛟 Il tuo kit di recupero'),
      help: T('Questo codice viene mostrato <b>una sola volta</b>. Stampalo o scrivilo a mano e conservalo lontano dal dispositivo. Chiunque abbia il codice <b>e</b> l\'accesso ai tuoi file cifrati può aprire l\'archivio.'),
      preview: (i, box) => box.replaceChildren(el('div', { class: 'rec-kit' }, el('code', { class: 'rec-code' }, code), qr.cloneNode(true))),
      buttons: [
        { label: T('⬇ Scarica .txt'), fn: () => { api.downloadBytes(new TextEncoder().encode(kitText(code, meta)), 'SecretClip-recovery.txt', 'text/plain'); printed = true; return false; } },
        { label: T('🖨 Stampa'), fn: () => { printKit(code, meta, qr); printed = true; return false; } },
        { label: T('Fatto'), cls: 'primary', fn: () => { if (!printed && !confirm(T('Non hai stampato né scaricato il codice. Chiudere comunque? Non sarà più visibile.'))) return false; return true; } },
      ],
    });
  }
  const kitText = (code, meta) => [
    T('SecretClip — kit di recupero'), '',
    T('Codice di recupero:'), code, '',
    T('Archivio: {0}', meta.vaultId), T('Creato il: {0}', fmtDay(meta.recovery.createdAt)), '',
    T('Se dimentichi la password: nella schermata di sblocco premi «Password dimenticata?», inserisci questo codice e scegli una nuova password.'),
    T('Conserva questo foglio in un posto sicuro. Un nuovo kit annulla questo codice.'),
  ].join('\n');
  function printKit(code, meta, qr) {
    const box = $('#print-area');
    box.replaceChildren(el('div', { class: 'rec-print' },
      el('h1', {}, T('SecretClip — kit di recupero')),
      el('p', {}, T('Se dimentichi la password: nella schermata di sblocco premi «Password dimenticata?», inserisci questo codice e scegli una nuova password.')),
      el('div', { class: 'rec-print-code' }, code),
      qr.cloneNode(true),
      el('p', { class: 'rec-print-meta' }, T('Archivio: {0}', meta.vaultId) + ' · ' + T('Creato il: {0}', fmtDay(meta.recovery.createdAt))),
      el('p', {}, T('Conserva questo foglio in un posto sicuro. Un nuovo kit annulla questo codice.'))));
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); box.replaceChildren(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 500); }, 50);
  }

  /* ---------- nudges: offer the kit right after the vault is created, and a sidebar reminder until it exists ----------
   * A forgotten password without a kit means the notes are lost for good, and the kit is easy to overlook in the
   * settings. "Later" in the sidebar hides the reminder for 7 days on this device. Never shown inside the decoy vault. */
  const SNOOZE_KEY = vk('secretclip.recoveryNudgeSnooze');
  const snoozedUntil = () => { try { return Number(localStorage.getItem(SNOOZE_KEY)) || 0; } catch { return 0; } };
  const snooze = days => { try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + days * 86_400_000)); } catch { /* storage unavailable */ } refreshNudge(); };
  const nudge = el('div', { class: 'rec-nudge', hidden: true, role: 'status' },
    el('div', { class: 'rec-nudge-text' }, icon('life-buoy', 16),
      el('span', {}, T('Nessun kit di recupero: se dimentichi la password, le note sono perse.'))),
    el('div', { class: 'rec-nudge-actions' },
      el('button', { type: 'button', class: 'small primary', onclick: () => kitDialog() }, T('Crea il kit')),
      el('button', { type: 'button', class: 'small', title: T('Ricordamelo tra 7 giorni'), onclick: () => snooze(7) }, T('Più tardi'))));
  $('#btn-sync').before(nudge);
  async function refreshNudge() {
    const meta = state.key ? await db.getMeta('vault') : null;
    nudge.hidden = !meta || !!meta.recovery || !!state.decoy || snoozedUntil() > Date.now();
  }
  async function makeKit(password) {
    try {
      const { meta, code } = await C.addRecovery(await db.getMeta('vault'), password);
      await saveMeta(meta);
      await refreshSettings();
      return { meta, code };
    } catch (ex) { throw new Error(ex.message === T('Password errata') ? T('Password dell\'archivio errata') : ex.message); }
  }
  /** Dialog that creates the kit. With `password` (just after the vault is created) it does not ask for it again. */
  function kitDialog(password = null) {
    const inputs = embeds.openDialog({
      title: T('🛟 Proteggiti dalla password dimenticata'),
      help: T('Se dimentichi la password <b>nessuno</b> può aprire le tue note, nemmeno lo sviluppatore. Il <b>kit di recupero</b> è un codice da stampare e conservare lontano dal computer: ti permette di scegliere una nuova password. Ci vuole un minuto.'),
      fields: password ? [] : [{ name: 'pass', label: T('Password dell\'archivio'), type: 'password' }],
      buttons: [
        { label: T('Più tardi'), fn: () => { password = null; } },
        { label: T('Crea il kit ora'), cls: 'primary', fn: async i => {
          const pw = password || i.pass?.value;
          if (!pw) throw new Error(T('Scrivi la password dell\'archivio'));
          const kit = await makeKit(pw);
          password = null;
          if (i.pass) i.pass.value = '';
          setTimeout(() => showKit(kit.code, kit.meta), 0); // reopen the shared dialog with the code once this one closes
        } },
      ],
    });
    if (inputs.pass) inputs.pass.autocomplete = 'current-password';
  }
  /** Called right after a new vault is created. */
  async function offerKit(password) {
    if (state.decoy || (await db.getMeta('vault'))?.recovery) return;
    kitDialog(password);
  }
  api.onUnlock(() => refreshNudge());
  api.onLock?.(() => { nudge.hidden = true; });

  /* ---------- lock screen: "Forgot your password?" ---------- */
  const forgot = el('button', { type: 'button', class: 'vault-ghost forgot-btn', hidden: true, onclick: () => recoverDialog() }, icon('life-buoy', 16), el('span', {}, T('Password dimenticata?')));
  $('#unlock-error').after(forgot);
  async function refreshLock() {
    const meta = await db.getMeta('vault');
    forgot.hidden = !meta?.recovery;
  }
  function recoverDialog() {
    const inputs = embeds.openDialog({
      title: T('Recupera l\'archivio'),
      help: T('Inserisci il codice del kit di recupero (32 caratteri, i trattini sono facoltativi) e scegli una nuova password. Le note non vengono toccate.'),
      fields: [
        { name: 'code', label: T('Codice di recupero'), placeholder: 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX' },
        { name: 'p1', label: T('Nuova password'), type: 'password' },
        { name: 'p2', label: T('Ripeti la nuova password'), type: 'password' },
      ],
      buttons: [
        { label: T('📷 Leggi il QR da una foto'), fn: async i => {
          const f = await pickImage();
          if (!f) return false;
          const txt = await readQr(f);
          i.code.value = txt.replace(/^SCREC:/, '');
          return false;
        } },
        { label: T('Annulla') },
        { label: T('Recupera e sblocca'), cls: 'primary', fn: async i => {
          if (i.p1.value !== i.p2.value) throw new Error(T('Le password non coincidono'));
          if (i.p1.value.length < 8) throw new Error(T('Minimo 8 caratteri (meglio una frase lunga)'));
          if (C.normCode(i.code.value).length !== 32) throw new Error(T('Il codice ha 32 caratteri'));
          const meta = await C.recoverVault(await db.getMeta('vault'), i.code.value, i.p1.value);
          await db.setMeta('vault', meta);
          state.meta = meta;
          state.key = await C.unlockVault(meta, i.p1.value);
          state.decoy = false;
          i.p1.value = i.p2.value = i.code.value = '';
          toast(T('Nuova password impostata. Gli altri dispositivi la useranno dopo la prossima sincronizzazione.'), 6000);
          await api.afterUnlock();
        } },
      ],
    });
    inputs.code.spellcheck = false;
    inputs.code.style.fontFamily = 'ui-monospace, monospace';
  }
  function pickImage() {
    return new Promise(res => {
      const inp = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
      inp.addEventListener('change', () => res(inp.files[0] || null), { once: true });
      inp.click();
    });
  }

  /* ---------- decoy vault ---------- */
  async function createDecoy() {
    try {
      if (state.decoy) throw new Error(T('Password errata'));
      if (dcPass.value !== dcPass2.value) throw new Error(T('Le password esca non coincidono'));
      if (dcPass.value.length < 8) throw new Error(T('La password esca deve avere almeno 8 caratteri'));
      api.smsg(T('Creazione dell\'archivio esca…'));
      const { meta, key } = await C.createDecoy(await db.getMeta('vault'), state.key, dcMain.value, dcPass.value);
      // a believable starting content, encrypted with the decoy key
      const put = async payload => {
        const id = C.randomId();
        await db.putItem({ id, ...(await C.encryptJSON(key, id, payload)), updatedAt: Date.now(), deleted: false, dirty: true });
        return id;
      };
      const nb = await put({ type: 'notebook', name: T('Generale') });
      await put({ type: 'note', title: T('Lista della spesa'), notebookId: nb, createdAt: Date.now(), tags: [],
        html: `<ul class="checklist"><li>${T('Latte')}</li><li>${T('Pane')}</li><li>${T('Caffè')}</li></ul>` });
      await put({ type: 'note', title: T('Idee per il weekend'), notebookId: nb, createdAt: Date.now(), tags: [],
        html: `<p>${T('Passeggiata in centro, cinema la sera.')}</p>` });
      await saveMeta(meta);
      state.decoyKey = key;
      dcMain.value = dcPass.value = dcPass2.value = '';
      api.smsg(T('Archivio esca creato. Bloccando e sbloccando con la password esca puoi aggiungere note credibili.'));
      refreshSettings();
    } catch (ex) { api.smsg(ex.message === T('Password errata') ? T('Password vera dell\'archivio errata') : ex.message); }
  }
  async function removeDecoy() {
    try {
      if (!confirm(T('Eliminare l\'archivio esca e le sue note?'))) return;
      const meta = await db.getMeta('vault');
      const next = await C.removeDecoy(meta, dcMain.value);
      // erase the decoy items (only they decrypt with the decoy key)
      const key = state.decoyKey;
      if (key) {
        for (const rec of await db.getAllItems()) {
          if (rec.deleted || rec.stub || !rec.ct) continue;
          try { await C.decryptJSON(key, rec.id, rec); await db.putItem({ id: rec.id, iv: '', ct: '', updatedAt: Date.now(), deleted: true, dirty: true }); } catch { /* not a decoy item */ }
        }
      }
      await saveMeta(next);
      state.decoyKey = null;
      dcMain.value = '';
      api.smsg(T('Archivio esca eliminato.'));
      refreshSettings();
    } catch (ex) { api.smsg(ex.message === T('Password errata') ? T('Password vera dell\'archivio errata') : ex.message); }
  }

  /* ================================================================================
   * Self-destructing notes (note.expiresAt): erased for good, on every device, at that time.
   * ================================================================================ */
  const EXPIRY = [['1h', 'Tra 1 ora', 3600e3], ['1d', 'Tra 1 giorno', 86400e3], ['7d', 'Tra 7 giorni', 7 * 86400e3], ['30d', 'Tra 30 giorni', 30 * 86400e3]];
  function expiryDialog() {
    const n = api.currentNote();
    if (!n) return;
    const labels = [...EXPIRY.map(e => T(e[1])), T('Data e ora…')];
    const toLocal = ts => { const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
    embeds.openDialog({
      title: T('⏳ Autodistruzione della nota'),
      help: T('All\'ora scelta la nota viene cancellata definitivamente (con le versioni precedenti e gli allegati) su tutti i dispositivi sincronizzati. Non passa dal cestino.'),
      fields: [
        { name: 'when', label: T('Quando'), type: 'select', options: labels, value: labels[1] },
        { name: 'at', label: T('Data e ora (se scegli “Data e ora…”)'), type: 'datetime-local', value: toLocal(n.expiresAt || Date.now() + 86400e3) },
      ],
      buttons: [
        ...(n.expiresAt ? [{ label: T('Annulla l\'autodistruzione'), cls: 'secondary danger', fn: () => setExpiry(n.id, null) }] : []),
        { label: T('Chiudi') },
        { label: T('Imposta'), cls: 'primary', fn: async i => {
          const idx = labels.indexOf(i.when.value);
          const at = idx < EXPIRY.length ? Date.now() + EXPIRY[idx][2] : new Date(i.at.value).getTime();
          if (!at || at <= Date.now()) throw new Error(T('Scegli un momento nel futuro'));
          await setExpiry(n.id, at);
        } },
      ],
    });
  }
  async function setExpiry(id, at) {
    await api.flushSave();
    const n = state.items.get(id);
    if (!n) return;
    const { expiresAt: _e, ...rest } = n;
    const saved = await api.saveItem(at ? { ...rest, expiresAt: at } : rest);
    if (id === state.currentId) api.renderNoteBanners(saved);
    api.renderList();
    toast(at ? T('La nota si autodistruggerà il {0}', api.fmtDate(at)) : T('Autodistruzione annullata'));
  }
  async function sweepExpired() {
    if (!state.key) return;
    const now = Date.now();
    for (const n of api.allNotes()) {
      if (n.expiresAt && n.expiresAt <= now) {
        await api.purgeNote(n.id, false);
        toast(T('Una nota si è autodistrutta'), 4000);
      }
    }
  }
  setInterval(() => { sweepExpired().catch(ex => console.warn('expiry', ex)); }, 30_000);
  api.onUnlock(() => sweepExpired());
  api.addBanner((n, box) => {
    if (!n.expiresAt || n.trashedAt) return;
    box.append(el('div', { class: 'banner due' }, icon('hourglass', 16),
      el('span', {}, T('Si autodistrugge il {0}', api.fmtDate(n.expiresAt))),
      el('button', { class: 'small', onclick: expiryDialog }, T('Modifica'))));
  });
  api.addMoreItems(() => [{ label: T('⏳  Autodistruzione…'), fn: expiryDialog }]);
  api.addCommands([
    { label: 'Autodistruzione della nota…', icon: 'hourglass', run: expiryDialog, when: api.inNote, alias: 'expire self destruct' },
    { label: 'Kit di recupero', icon: 'life-buoy', run: () => { $('#btn-settings').click(); setTimeout(() => recFs.scrollIntoView({ block: 'center' }), 100); }, alias: 'recovery' },
  ]);

  return { refreshLock, refreshSettings, setExpiry, offerKit, refreshNudge };
}
