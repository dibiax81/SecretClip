// SecretClip — command palette / "Go to anything" (Ctrl+K or Ctrl+Shift+P), inspired by Joplin.
//
// One search box for notes, notebooks, tags, saved searches and commands. Fuzzy matching on the
// titles (letters in order, bonus for word starts and consecutive letters). Typing ">" first shows
// only the commands, "#" only the tags, "@" only the notebooks.
// Everything happens in memory on the decrypted titles: nothing is stored.

import { t as T } from './i18n.js';
import { icon } from './icons.js';
import { fold } from './search.js';

/** Fuzzy score of `q` in `text` (higher = better), or -1 when the letters are not all there in order. */
export function fuzzy(q, text) {
  if (!q) return 0;
  const s = fold(text || ''), p = fold(q);
  if (!p) return 0;
  const direct = s.indexOf(p);
  if (direct >= 0) return 1000 - direct * 2 - (s.length - p.length) * 0.1 + (direct === 0 || /\W/.test(s[direct - 1]) ? 200 : 0);
  let score = 0, si = 0, prev = -2;
  for (const ch of p) {
    if (ch === ' ') continue;
    const i = s.indexOf(ch, si);
    if (i < 0) return -1;
    score += 10;
    if (i === prev + 1) score += 15;               // consecutive letters
    if (i === 0 || /[\s\-_/.(]/.test(s[i - 1])) score += 20; // start of a word
    score -= Math.min(10, i - si);                  // gaps cost a little
    prev = i; si = i + 1;
  }
  return score - s.length * 0.05;
}

export function initPalette(api) {
  const { el, notes, notebooks, allTags, savedSearches, nbPath, openNote, selectNb, applySearch } = api;
  const dlg = el('dialog', { class: 'palette', 'aria-label': T('Vai a…') });
  const input = el('input', { type: 'text', class: 'pal-input', placeholder: T('Cerca note, quaderni, tag e comandi…  (> comandi · # tag · @ quaderni)'), autocomplete: 'off', spellcheck: 'false' });
  const list = el('div', { class: 'pal-list', role: 'listbox' });
  const foot = el('div', { class: 'pal-foot' }, T('↑↓ per scegliere · Invio per aprire · Esc per chiudere'));
  dlg.append(el('div', { class: 'pal-head' }, icon('search', 17), input), list, foot);
  document.body.append(dlg);
  let rows = [], cur = 0;

  /** Commands: { label, icon, keys, run, when? } — `when` hides the command when it doesn't apply. */
  const commands = () => api.commands().filter(c => !c.when || c.when());

  function candidates(q) {
    let mode = 'all';
    if (q.startsWith('>')) { mode = 'cmd'; q = q.slice(1); }
    else if (q.startsWith('#')) { mode = 'tag'; q = q.slice(1); }
    else if (q.startsWith('@')) { mode = 'nb'; q = q.slice(1); }
    q = q.trim();
    const out = [];
    const push = (kind, label, sub, ico, run, bonus = 0, extra = '', id = null) => {
      const sc = fuzzy(q, label + (extra ? ' ' + extra : ''));
      if (sc >= 0) out.push({ kind, label, sub, ico, run, id, score: sc + bonus });
    };
    if (mode === 'all' || mode === 'cmd') {
      for (const c of commands()) push('cmd', T(c.label), c.keys || '', c.icon || 'command', c.run, mode === 'cmd' ? 0 : -40, c.alias || '');
    }
    if (mode === 'all') {
      const recent = new Map(api.recentIds().map((id, i) => [id, 60 - i * 4]));
      for (const n of notes()) {
        const title = n.title || api.noteTexts(n).text.slice(0, 60) || T('Senza titolo');
        const where = n.notebookId && api.state.items.get(n.notebookId) ? nbPath(n.notebookId) : '';
        push('note', title, where, n.protected ? 'lock' : 'file-text', () => openNote(n.id), (recent.get(n.id) || 0) + (n.pinned ? 15 : 0), '', n.id);
      }
    }
    if (mode === 'all' || mode === 'nb') {
      for (const nb of notebooks()) push('nb', nbPath(nb.id), T('Quaderno'), 'folder', () => selectNb(nb.id), mode === 'nb' ? 0 : -10);
    }
    if (mode === 'all' || mode === 'tag') {
      for (const t of allTags()) push('tag', '#' + t.name, T('{0} note', t.count), 'tag', () => applySearch('tag:' + (/\s/.test(t.name) ? `"${t.name}"` : t.name)), mode === 'tag' ? 0 : -15, t.name);
    }
    if (mode === 'all') for (const s of savedSearches()) push('search', s.name, s.query, 'star', () => applySearch(s.query), -10);
    if (!q && mode === 'all') {
      // empty box: recent notes first, then the commands
      const byId = new Map(out.filter(o => o.kind === 'note').map(o => [o.id, o]));
      const rec = api.recentIds().map(id => byId.get(id)).filter(Boolean).slice(0, 8);
      return [...rec, ...out.filter(o => o.kind === 'cmd')].slice(0, 60);
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 60);
  }

  const KIND = { cmd: 'Comando', note: 'Nota', nb: 'Quaderno', tag: 'Tag', search: 'Ricerca salvata' };
  function render() {
    rows = candidates(input.value);
    cur = Math.min(cur, Math.max(0, rows.length - 1));
    list.replaceChildren(...rows.map((r, i) => el('div', {
      class: 'pal-row' + (i === cur ? ' on' : ''), role: 'option', 'aria-selected': String(i === cur),
      onmousemove: () => { if (cur !== i) { cur = i; paint(); } },
      onclick: () => choose(i),
    }, icon(r.ico, 16), el('span', { class: 'pal-label' }, r.label), r.sub ? el('span', { class: 'pal-sub' }, r.sub) : '',
      el('span', { class: 'pal-kind' }, T(KIND[r.kind])))));
    if (!rows.length) list.append(el('div', { class: 'pal-empty' }, T('Nessun risultato')));
  }
  function paint() {
    [...list.children].forEach((c, i) => { c.classList.toggle('on', i === cur); c.setAttribute('aria-selected', String(i === cur)); });
    list.children[cur]?.scrollIntoView({ block: 'nearest' });
  }
  function choose(i) {
    const r = rows[i];
    if (!r) return;
    dlg.close();
    setTimeout(() => r.run(), 0);
  }
  input.addEventListener('input', () => { cur = 0; render(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); cur = Math.min(rows.length - 1, cur + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cur = Math.max(0, cur - 1); paint(); }
    else if (e.key === 'PageDown') { e.preventDefault(); cur = Math.min(rows.length - 1, cur + 8); paint(); }
    else if (e.key === 'PageUp') { e.preventDefault(); cur = Math.max(0, cur - 8); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(cur); }
  });
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

  function open(prefix = '') {
    if (!api.state.key) return;
    if (dlg.open) { input.select(); return; }
    input.value = prefix; cur = 0;
    render();
    dlg.showModal();
    input.focus();
  }
  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    if ((!e.shiftKey && (k === 'k' || e.code === 'KeyK')) || (e.shiftKey && (k === 'p' || e.code === 'KeyP'))) {
      if (!api.state.key) return;
      e.preventDefault();
      open(e.shiftKey ? '>' : '');
    }
  });
  return { open, close: () => dlg.open && dlg.close() };
}
