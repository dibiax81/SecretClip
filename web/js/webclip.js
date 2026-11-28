// SecretClip — web clipper, app side (desktop only). The browser extension in the clipper/ folder sends pages,
// selections and screenshots to a receiver on 127.0.0.1 (src-tauri/src/clipper.rs) protected by a pairing
// code; here they become encrypted notes in the "Web clips" notebook as soon as the vault is unlocked.

import { t as T, tp as Tp } from './i18n.js';
import { icon } from './icons.js';

export function initWebClip(api) {
  const { el, state, toast, $ } = api;
  if (!api.isDesktop) return { process: async () => {} };

  const token = () => localStorage.getItem('sc.clipToken') || '';
  const enabled = () => localStorage.getItem('sc.clipOn') === '1';
  const newToken = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return [...a].map(b => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join(''); };
  let port = 0;

  async function apply() {
    try {
      port = await api.invoke('clipper_config', { token: enabled() ? token() : '' });
      refresh();
    } catch (ex) { status.textContent = T('Web clipper non avviato: {0}', ex?.message || ex); }
  }

  /* ---------- settings ---------- */
  const onSel = el('select', { onchange: e => {
    if (e.target.value === '1' && !token()) localStorage.setItem('sc.clipToken', newToken());
    localStorage.setItem('sc.clipOn', e.target.value);
    apply();
  } }, el('option', { value: '0' }, T('Disattivato')), el('option', { value: '1' }, T('Attivo: ricevi dalla estensione del browser')));
  const tokIn = el('input', { type: 'text', readOnly: true, class: 'mono', spellcheck: 'false' });
  const status = el('p', { class: 'muted small-text' });
  const fs = el('fieldset', { class: 'fs-clipper desktop-only' },
    el('legend', {}, T('Web clipper')),
    el('p', { class: 'muted small-text' }, T('Salva pagine, articoli, selezioni e screenshot dal browser con l\'estensione SecretClip (cartella “clipper” del progetto). L\'estensione li manda solo a questa app, su questo computer; qui diventano note cifrate.')),
    el('label', {}, T('Ricezione'), onSel),
    el('label', { class: 'clip-tok' }, T('Codice di abbinamento (da incollare nell\'estensione)'), el('div', { class: 'row tight' }, tokIn,
      el('button', { type: 'button', class: 'secondary small', title: T('Copia'), onclick: () => { api.copy(token()); toast(T('Codice copiato')); } }, icon('copy', 15)),
      el('button', { type: 'button', class: 'secondary small', title: T('Nuovo codice (l\'estensione andrà riabbinata)'), onclick: () => { if (!confirm(T('Creare un nuovo codice? L\'estensione andrà riabbinata.'))) return; localStorage.setItem('sc.clipToken', newToken()); apply(); } }, icon('sync', 15)))),
    status);
  const before = [...api.settingsBox().querySelectorAll('fieldset')].find(f => f.querySelector('#btn-export'));
  before.before(fs);
  function refresh() {
    onSel.value = enabled() ? '1' : '0';
    tokIn.value = token();
    fs.querySelector('.clip-tok').hidden = !enabled();
    status.textContent = enabled() ? (port ? T('In ascolto su 127.0.0.1:{0} (solo da questo computer).', port) : T('Avvio…')) : '';
  }
  $('#btn-settings').addEventListener('click', refresh);

  /* ---------- incoming clips → notes ---------- */
  async function clipsNotebook() {
    const name = T('Ritagli web');
    let nb = api.notebooks().find(x => x.name === name && !x.parentId && !x.protected);
    if (!nb) nb = await api.saveItem({ id: api.C.randomId(), type: 'notebook', name, parentId: null, color: '#0EA5E9' });
    return nb.id;
  }
  const esc = s => api.escapeHTML(String(s || ''));
  function noteHtml(c) {
    const parts = [];
    let host = '';
    try { host = new URL(c.url).hostname; } catch { /* no address */ }
    if (/^https?:/i.test(c.url || '')) parts.push(`<p>🔗 <a href="${esc(c.url)}">${esc(c.site || host || c.url)}</a></p>`);
    if (c.note) parts.push(`<blockquote>${esc(c.note)}</blockquote>`);
    if (c.kind === 'bookmark') { if (c.description) parts.push(`<p>${esc(c.description)}</p>`); }
    else parts.push(c.html || '');
    return api.sanitize(parts.join(''));
  }
  let busy = false;
  async function process() {
    if (!state.key || state.decoy || busy) return;
    busy = true;
    try {
      const clips = await api.invoke('clipper_take');
      if (!clips?.length) return;
      const nbId = await clipsNotebook();
      for (const c of clips) {
        const title = String(c.title || c.url || T('Ritaglio web')).slice(0, 200);
        const tags = Array.isArray(c.tags) ? c.tags.map(t => String(t).slice(0, 40)).filter(Boolean).slice(0, 10) : [];
        await api.createNote({ title, html: noteHtml(c), tags, notebookId: nbId, open: false, extra: { source: /^https?:/i.test(c.url || '') ? String(c.url).slice(0, 2000) : undefined } });
      }
      api.renderAll();
      toast(Tp(clips.length, '🌐 1 ritaglio web salvato in “{1}”', '🌐 {0} ritagli web salvati in “{1}”', T('Ritagli web')), 5000, clips.length === 1 ? null : { label: T('Apri'), fn: () => api.selectNb(nbId) });
    } catch (ex) { toast(T('Web clipper: {0}', ex?.message || ex), 6000); }
    finally { busy = false; }
  }
  window.__TAURI__?.event?.listen('clip-received', () => process()).catch(() => {});
  api.onUnlock(() => process());
  if (enabled()) apply();
  return { process, apply };
}
