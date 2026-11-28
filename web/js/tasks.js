// SecretClip — to-do summary ("Tasks"), inspired by OneNote's tag summary and Evernote Tasks.
//
// Collects every checklist item (ul.checklist > li) of every readable note into one view, grouped by
// due date. A due date is written in the item itself: "@2026-12-01", "@1/12/2026" or "@1/12"
// (day/month, the next occurrence). Ticking an item here updates the note it comes from.
// Locked protected notes are skipped (their content is not readable until they are unlocked).

import { t as T, tp as Tp, locale } from './i18n.js';
import { icon } from './icons.js';
import { fold } from './search.js';

const DAY = 86_400_000;
const DUE_RE = /(?:^|\s)@(\d{4})-(\d{1,2})-(\d{1,2})\b|(?:^|\s)@(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?![\d/.])/;

/** Due date (local midnight, ms) written in a task text, or null. */
export function parseDue(text, now = new Date()) {
  const m = (text || '').match(DUE_RE);
  if (!m) return null;
  let y, mo, d;
  if (m[1]) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else {
    d = +m[4]; mo = +m[5];
    if (m[6]) { y = +m[6]; if (y < 100) y += 2000; }
    else {
      y = now.getFullYear();
      // without the year: the next occurrence (a date already gone this year by more than 6 months → next year)
      if (new Date(y, mo - 1, d).getTime() < now.getTime() - 182 * DAY) y++;
    }
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d);
  return dt.getMonth() === mo - 1 ? dt.getTime() : null;
}
const startOfDay = (ts = Date.now()) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** All the checklist items of a note's html: [{ index, text, done, due }]. */
export function tasksOf(html) {
  if (!html || !html.includes('checklist')) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('ul.checklist > li')].map((li, index) => {
    const text = ownText(li).replace(/\s+/g, ' ').trim();
    return { index, text, done: li.classList.contains('checked'), due: parseDue(text) };
  }).filter(t => t.text);
}
/** Text of a list item without its nested sub-lists. */
function ownText(li) {
  const c = li.cloneNode(true);
  c.querySelectorAll('ul, ol').forEach(x => x.remove());
  return c.textContent || '';
}

export function bucketOf(due, now = Date.now()) {
  if (due == null) return 'none';
  const today = startOfDay(now);
  if (due < today) return 'overdue';
  if (due < today + DAY) return 'today';
  if (due < today + 2 * DAY) return 'tomorrow';
  if (due < today + 7 * DAY) return 'week';
  return 'later';
}
const BUCKETS = [
  ['overdue', 'Scadute'], ['today', 'Oggi'], ['tomorrow', 'Domani'], ['week', 'Prossimi 7 giorni'], ['later', 'Più avanti'], ['none', 'Senza scadenza'],
];
const FILTERS = [['open', 'Da fare'], ['due', 'Con scadenza'], ['done', 'Completate'], ['all', 'Tutte']];

export function initTasks(api) {
  const { el, state } = api;
  let filter = 'open';
  try { filter = localStorage.getItem('sc.taskFilter') || 'open'; } catch { /* storage not available */ }

  /** Every task of every readable active note. */
  function collect() {
    const out = [];
    let locked = 0;
    for (const n of api.notes()) {
      const html = n.id === state.currentId && !api.editorWrapHidden() ? api.editorHTML() : api.readableHtml(n);
      if (n.protected && !html) { locked++; continue; }
      for (const t of tasksOf(html)) out.push({ ...t, note: n });
    }
    return { tasks: out, locked };
  }

  function counts() {
    const { tasks } = collect();
    const open = tasks.filter(t => !t.done);
    return { open: open.length, overdue: open.filter(t => t.due != null && t.due < startOfDay()).length, today: open.filter(t => bucketOf(t.due) === 'today').length };
  }

  /** Tick / untick the index-th checklist item of a note. */
  async function toggle(noteId, index, done) {
    const n = state.items.get(noteId);
    if (!n) return;
    if (noteId === state.currentId && !api.editorWrapHidden()) {
      const li = api.editor.querySelectorAll('ul.checklist > li')[index];
      if (li) { li.classList.toggle('checked', done); api.scheduleSave(); await api.flushSave(); }
      return;
    }
    const html = api.readableHtml(n);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const li = doc.querySelectorAll('ul.checklist > li')[index];
    if (!li) return;
    li.classList.toggle('checked', done);
    await api.setNoteHtml(noteId, doc.body.innerHTML);
  }

  async function openAt(noteId, index) {
    await api.openNote(noteId);
    const li = api.editor.querySelectorAll('ul.checklist > li')[index];
    if (!li) return;
    li.scrollIntoView({ block: 'center' });
    li.classList.add('flash');
    setTimeout(() => li.classList.remove('flash'), 1600);
  }

  /** New task in the "Tasks" inbox note (created on first use). */
  async function addTask(text) {
    text = text.trim();
    if (!text) return;
    let inbox = api.notes().find(n => n.taskInbox && !n.protected);
    const li = `<li>${api.escapeHTML(text)}</li>`;
    if (!inbox) {
      await api.createNote({ title: T('Attività'), html: `<ul class="checklist">${li}</ul>`, open: false, extra: { taskInbox: true } });
    } else {
      const html = api.readableHtml(inbox);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      let ul = doc.querySelector('ul.checklist');
      if (!ul) { ul = doc.createElement('ul'); ul.className = 'checklist'; doc.body.append(ul); }
      ul.insertAdjacentHTML('beforeend', li);
      if (inbox.id === state.currentId && !api.editorWrapHidden()) {
        let eul = api.editor.querySelector('ul.checklist');
        if (!eul) { eul = document.createElement('ul'); eul.className = 'checklist'; api.editor.append(eul); }
        eul.insertAdjacentHTML('beforeend', li);
        api.scheduleSave(); await api.flushSave();
      } else await api.setNoteHtml(inbox.id, doc.body.innerHTML);
    }
  }

  const fmtDue = ts => new Date(ts).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });

  /** Render the task view into the note list pane. */
  function render(listEl) {
    const { tasks, locked } = collect();
    const q = fold(api.query().trim());
    let shown = tasks.filter(t => (filter === 'open' ? !t.done : filter === 'done' ? t.done : filter === 'due' ? !t.done && t.due != null : true));
    if (q) shown = shown.filter(t => fold(t.text + ' ' + (t.note.title || '')).includes(q));
    const head = el('div', { class: 'task-head' },
      el('form', { class: 'task-add', onsubmit: async e => {
        e.preventDefault();
        const inp = e.currentTarget.querySelector('input');
        try { await addTask(inp.value); inp.value = ''; api.renderAll(); } catch (ex) { api.toast(ex.message, 5000); }
      } }, icon('plus', 16), el('input', { type: 'text', placeholder: T('Nuova attività…  (@31/12 per la scadenza)'), autocomplete: 'off' })),
      el('div', { class: 'task-filters' }, ...FILTERS.map(([k, label]) => el('button', {
        type: 'button', class: 'chip' + (k === filter ? ' on' : ''),
        onclick: () => { filter = k; try { localStorage.setItem('sc.taskFilter', k); } catch { /* storage not available */ } render(listEl); },
      }, T(label)))));
    listEl.replaceChildren(head);
    api.setListCount(Tp(shown.length, '{0} attività', '{0} attività'));
    if (!shown.length) {
      listEl.append(el('div', { class: 'list-empty' }, filter === 'done' ? T('Nessuna attività completata') :
        T('Nessuna attività. Le voci delle liste di controllo di tutte le note compaiono qui; scrivi @31/12 in una voce per darle una scadenza.')));
    }
    const groups = new Map(BUCKETS.map(([k]) => [k, []]));
    for (const t of shown) groups.get(filter === 'done' ? 'none' : bucketOf(t.due)).push(t);
    for (const [k, label] of BUCKETS) {
      const g = groups.get(k);
      if (!g.length) continue;
      g.sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || (b.note.updatedAt - a.note.updatedAt) || a.index - b.index);
      if (filter !== 'done') listEl.append(el('div', { class: 'task-group ' + k }, T(label), el('span', { class: 'count' }, String(g.length))));
      for (const t of g) {
        const cb = el('button', { type: 'button', class: 'task-cb' + (t.done ? ' on' : ''), title: t.done ? T('Segna come da fare') : T('Segna come fatta'),
          onclick: async e => {
            e.stopPropagation();
            const row = e.currentTarget.closest('.task-row');
            row.classList.toggle('done', !t.done);
            try { await toggle(t.note.id, t.index, !t.done); } catch (ex) { api.toast(ex.message, 5000); }
            setTimeout(() => api.renderAll(), 350);
          } }, icon('check', 13));
        const title = t.note.title || api.noteTexts(t.note).text.slice(0, 40) || T('Senza titolo');
        listEl.append(el('div', { class: 'task-row' + (t.done ? ' done' : ''), onclick: () => openAt(t.note.id, t.index) },
          cb,
          el('div', { class: 'task-body' },
            el('div', { class: 'task-text' }, t.text),
            el('div', { class: 'd' }, el('span', { class: 'nbm' }, icon('file-text', 12), title),
              t.due != null ? el('span', { class: 'task-due ' + bucketOf(t.due) }, icon('calendar', 12), fmtDue(t.due)) : ''))));
      }
    }
    if (locked) listEl.append(el('div', { class: 'list-empty small' }, Tp(locked, '1 nota protetta bloccata non è inclusa', '{0} note protette bloccate non sono incluse')));
  }

  return { render, collect, counts, toggle, openAt, addTask };
}
