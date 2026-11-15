// SecretClip — links between notes (wiki links, as in OneNote/Joplin/Obsidian).
//
// - Type [[ and the list of notes appears: pick with ↑/↓ and Enter (or click).
//   At the bottom there's "＋ Create note …" to create a note with that title on the fly.
// - You can also type the whole title: [[Title]] becomes a link (if the note doesn't exist
//   it is created).
// - The link is <a href="#note:ID" class="note-link">Title</a>: it stays valid even if you rename
//   the note (the text updates when you reopen the note that contains the link).


import { t as T } from './i18n.js';
const OPEN_RE = /\[\[([^[\]\n]{0,60})$/;
const DONE_RE = /\[\[([^[\]\n]{1,120})\]\]$/;
export const NOTE_HREF_RE = /^#note:([0-9a-f]{8,64})$/;

export function initNoteLinks(editor, { search, resolveTitle, create, titleOf, onChange, toast }) {
  const pop = document.createElement('div');
  pop.className = 'ctx-menu nl-pop';
  pop.hidden = true;
  document.body.append(pop);

  let items = [];
  let index = 0;
  let ctx = null; // { node, start, end, query }

  function caretText() {
    const sel = getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return null;
    const node = sel.anchorNode;
    if (node?.nodeType !== 3 || !editor.contains(node)) return null;
    if (node.parentElement.closest('a, pre, code')) return null;
    return { node, offset: sel.anchorOffset, before: node.data.slice(0, sel.anchorOffset) };
  }

  function close() { pop.hidden = true; ctx = null; items = []; }

  function render() {
    pop.replaceChildren();
    const head = document.createElement('div');
    head.className = 'ctx-title';
    head.textContent = ctx.query ? T("Collega a una nota: “{0}”", ctx.query) : T('Collega a una nota');
    pop.append(head);
    if (!items.length) {
      const d = document.createElement('div');
      d.className = 'ctx-title';
      d.textContent = T('(nessuna nota)');
      pop.append(d);
    }
    items.forEach((it, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ctx-item' + (i === index ? ' hi' : '');
      b.textContent = it.create ? T("＋  Crea nota “{0}”", it.create) : `📄  ${it.title || T('Senza titolo')}`;
      b.addEventListener('mousedown', e => { e.preventDefault(); choose(i); });
      pop.append(b);
    });
  }

  function position() {
    const sel = getSelection();
    let r = sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
    if (!r || (!r.width && !r.height && !r.top)) r = ctx.node.parentElement.getBoundingClientRect();
    const h = pop.offsetHeight, w = pop.offsetWidth;
    pop.style.left = `${Math.max(4, Math.min(r.left, innerWidth - w - 4))}px`;
    pop.style.top = `${r.bottom + 4 + h > innerHeight ? Math.max(4, r.top - h - 4) : r.bottom + 4}px`;
  }

  function openFor(c, query) {
    ctx = { node: c.node, start: c.offset - query.length - 2, end: c.offset, query };
    items = search(query).slice(0, 8);
    const exact = items.some(it => (it.title || '').trim().toLowerCase() === query.trim().toLowerCase());
    if (query.trim() && !exact) items.push({ create: query.trim() });
    index = 0;
    render();
    pop.hidden = false;
    position();
  }

  /** Replace the [[… text with the link to the note. */
  function insertLink(node, start, end, id, title) {
    const range = document.createRange();
    range.setStart(node, Math.max(0, start));
    range.setEnd(node, Math.min(node.length, end));
    range.deleteContents();
    const a = document.createElement('a');
    a.href = '#note:' + id;
    a.className = 'note-link';
    a.textContent = title || T('Senza titolo');
    const space = document.createTextNode(' ');
    range.insertNode(space);
    range.insertNode(a);
    const sel = getSelection();
    const r = document.createRange();
    r.setStartAfter(space);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    onChange();
  }

  async function choose(i) {
    const it = items[i];
    const c = ctx;
    close();
    if (!it || !c) return;
    if (it.create) {
      try {
        const id = await create(it.create);
        insertLink(c.node, c.start, c.end, id, it.create);
        toast(T("Creata la nota “{0}”", it.create));
      } catch (ex) { toast(ex.message); }
    } else insertLink(c.node, c.start, c.end, it.id, it.title);
  }

  editor.addEventListener('input', async () => {
    const c = caretText();
    if (!c) { close(); return; }
    const done = c.before.match(DONE_RE);
    if (done) {
      close();
      const title = done[1].trim();
      if (!title) return;
      let id = resolveTitle(title);
      const start = c.offset - done[0].length;
      if (!id) {
        try { id = await create(title); toast(T("Creata la nota “{0}”", title)); } catch (ex) { toast(ex.message); return; }
      }
      insertLink(c.node, start, c.offset, id, titleOf(id)?.title || title);
      return;
    }
    const open = c.before.match(OPEN_RE);
    if (open) openFor(c, open[1]); else close();
  });

  editor.addEventListener('keydown', e => {
    if (pop.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      index = (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
      render();
    } else if ((e.key === 'Enter' || e.key === 'Tab') && items.length) {
      e.preventDefault(); e.stopPropagation();
      choose(index);
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      close();
    }
  }, true);

  document.addEventListener('mousedown', e => { if (!pop.hidden && !pop.contains(e.target)) close(); }, true);
  editor.addEventListener('blur', () => setTimeout(close, 150));
  editor.addEventListener('scroll', close, { passive: true });

  /** Toolbar button: insert [[ and open the list. */
  function insertTrigger() {
    editor.focus();
    document.execCommand('insertText', false, '[[');
    // 'insertText' fires the input event, which opens the list
  }

  /** Refresh the links of the open note: renamed titles, deleted or trashed notes. */
  function refresh() {
    for (const a of editor.querySelectorAll('a.note-link, a[href^="#note:"]')) {
      const m = (a.getAttribute('href') || '').match(NOTE_HREF_RE);
      const info = m ? titleOf(m[1]) : null;
      a.classList.add('note-link');
      a.classList.toggle('broken', !info);
      a.classList.toggle('trashed', !!info?.trashed);
      if (info?.title && a.textContent !== info.title) a.textContent = info.title;
    }
  }

  return { close, insertTrigger, refresh, isOpen: () => !pop.hidden };
}
