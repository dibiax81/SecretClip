// SecretClip — block editing.
// Every direct child of the editor (paragraph, heading, list, image, OCR box…) is a block.
// - ⋮⋮ handle always visible on the left of each block (highlighted on the active one)
// - Click the handle = select the block; Shift+click = range; Ctrl/Cmd+click = add/remove
// - With blocks selected: Del/Backspace deletes, Alt+↑/↓ moves, Ctrl+D duplicates, Esc cancels
// - Drag the handle to move blocks
// Block operations have their own undo: Ctrl+Z right after undoes them.


import { t as T } from './i18n.js';
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'TABLE', 'HR', 'IMG']);
const isBlockEl = n => n?.nodeType === 1 && BLOCK_TAGS.has(n.tagName);

export function initBlocks(editor, area, onChange, notify = () => {}, onAction = () => {}) {
  const mk = (cls, html, title) => {
    const d = document.createElement('div');
    d.className = cls;
    if (html) d.innerHTML = html;
    if (title) d.title = title;
    d.hidden = true;
    area.append(d);
    return d;
  };
  // Layer with one handle per block
  const layer = document.createElement('div');
  layer.className = 'blk-layer';
  area.append(layer);
  const handles = [];               // handle elements, reused
  const handleBlock = new WeakMap(); // handle -> block
  const bar = mk('blk-bar',
    '<button data-act="del" title="Elimina (Canc)">🗑 Elimina</button>' +
    '<button data-act="dup" title="Duplica (Ctrl+D)">⧉</button>' +
    '<button data-act="up" title="Sposta su (Alt+↑)">↑</button>' +
    '<button data-act="down" title="Sposta giù (Alt+↓)">↓</button>' +
    '<button data-act="dedup" title="Rimuovi i duplicati">🧹</button>');
  const dropLine = mk('blk-drop');

  let hoverBlock = null;
  let selected = [];
  let anchor = null;
  let drag = null;
  let undoStack = []; // editor snapshots before each block operation

  function snapshot() {
    undoStack.push(editor.innerHTML.replace(/\s?blk-sel/g, '').replace(/ class=""/g, ''));
    if (undoStack.length > 30) undoStack.shift();
  }
  function undo() {
    const html = undoStack.pop();
    if (html == null) return false;
    clear();
    editor.innerHTML = html;
    normalize();
    onChange();
    return true;
  }

  /* ---------- structure ---------- */
  function topBlock(node) {
    while (node && node.parentNode !== editor) node = node.parentNode;
    return isBlockEl(node) ? node : null;
  }
  const blocksInOrder = () => [...editor.children].filter(isBlockEl);
  const ordered = list => blocksInOrder().filter(b => list.includes(b));

  /** Wrap "loose" top-level text in <p>, so all content belongs to a block. */
  function normalize() {
    let n = editor.firstChild;
    while (n) {
      const next = n.nextSibling;
      if (n.nodeType === 3 && !n.textContent.trim()) { n.remove(); n = next; continue; }
      if (!isBlockEl(n) && (n.nodeType === 1 || n.nodeType === 3)) {
        const p = document.createElement('p');
        n.before(p);
        let cur = n;
        while (cur && !isBlockEl(cur)) { const nx = cur.nextSibling; p.append(cur); cur = nx; }
        n = cur;
        continue;
      }
      n = next;
    }
    if (!editor.firstChild) editor.innerHTML = '<p><br></p>';
  }

  /* ---------- positioning ---------- */
  function rel(block) {
    const a = area.getBoundingClientRect(), r = block.getBoundingClientRect();
    return { top: r.top - a.top, left: r.left - a.left, right: r.right - a.left, bottom: r.bottom - a.top, height: r.height, areaH: a.height };
  }
  let layoutQueued = false;
  function scheduleLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => { layoutQueued = false; layout(); });
  }
  /** Place a handle next to each block (only the ones visible in the area). */
  function layout() {
    const list = blocksInOrder();
    const a = area.getBoundingClientRect();
    if (!a.height) return; // editor hidden
    while (handles.length < list.length) {
      const h = document.createElement('div');
      h.className = 'blk-handle';
      h.textContent = '⋮⋮';
      h.title = T('Clic: seleziona il blocco · Trascina: sposta');
      layer.append(h);
      handles.push(h);
    }
    handles.forEach((h, i) => {
      const b = list[i];
      if (!b) { h.hidden = true; handleBlock.delete(h); return; }
      handleBlock.set(h, b);
      const r = b.getBoundingClientRect();
      const top = r.top - a.top, bottom = r.bottom - a.top;
      if (bottom < 0 || top > a.height || (!r.height && !r.width)) { h.hidden = true; return; }
      const lineH = b.tagName === 'IMG' ? 24 : Math.min(r.height || 24, parseFloat(getComputedStyle(b).lineHeight) || 24);
      h.style.top = `${top + lineH / 2 - 12}px`;
      h.style.left = `${Math.max(2, r.left - a.left - 30)}px`;
      h.hidden = false;
      h.classList.toggle('active', b === hoverBlock);
      h.classList.toggle('sel', selected.includes(b));
    });
  }
  function showHandle(block) {
    hoverBlock = block && editor.contains(block) ? block : null;
    handles.forEach(h => h.classList.toggle('active', !!hoverBlock && handleBlock.get(h) === hoverBlock));
  }
  function showBar() {
    if (!selected.length) { bar.hidden = true; return; }
    const dedup = bar.querySelector('[data-act="dedup"]');
    dedup.hidden = !(selected.length > 1 || selected.some(b => /^(UL|OL)$/.test(b.tagName) || (b.tagName === 'P' && b.querySelector('br'))));
    const r = rel(ordered(selected)[0]);
    bar.hidden = r.bottom < 0 || r.top > r.areaH;
    // at the top right of the block, so it doesn't cover the text
    bar.style.top = `${Math.max(4, r.top - 34)}px`;
    bar.style.left = `${Math.max(4, r.right - bar.offsetWidth)}px`;
  }
  function reposition() { layout(); showBar(); }

  /* ---------- selection ---------- */
  function select(list) {
    selected.forEach(b => b.classList.remove('blk-sel'));
    selected = list.filter(b => b && editor.contains(b));
    selected.forEach(b => b.classList.add('blk-sel'));
    handles.forEach(h => h.classList.toggle('sel', selected.includes(handleBlock.get(h))));
    if (selected.length) getSelection().removeAllRanges(); // no caret: keys act on blocks
    showBar();
  }
  function clear() { select([]); anchor = null; }

  function clickHandle(block, e) {
    if (!block) return;
    if (e.shiftKey && anchor && editor.contains(anchor)) {
      const all = blocksInOrder();
      const [i, j] = [all.indexOf(anchor), all.indexOf(block)].sort((x, y) => x - y);
      select(all.slice(i, j + 1));
    } else if (e.ctrlKey || e.metaKey) {
      select(selected.includes(block) ? selected.filter(b => b !== block) : [...selected, block]);
      anchor = block;
    } else {
      select([block]);
      anchor = block;
    }
  }

  /* ---------- actions ---------- */
  function isContiguous(list) {
    const all = blocksInOrder();
    const idx = list.map(b => all.indexOf(b));
    return idx.every((v, k) => k === 0 || v === idx[k - 1] + 1);
  }

  function deleteSelected() {
    const list = ordered(selected);
    if (!list.length) return;
    select([]);
    snapshot();
    const after = list[list.length - 1].nextElementSibling || list[0].previousElementSibling;
    list.forEach(b => b.remove());
    normalize();
    // caret on the next block, so you can keep typing
    const target = after && editor.contains(after) ? after : editor.firstElementChild;
    if (target) {
      editor.focus();
      const r = document.createRange();
      r.selectNodeContents(target);
      r.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }
    notify(list.length === 1 ? T('Blocco eliminato · Ctrl+Z per annullare') : T("{0} blocchi eliminati · Ctrl+Z per annullare", list.length));
    onChange();
  }

  function moveBlocks(list, ref) {
    snapshot();
    // ref = block to insert before (null = at the end)
    while (ref && list.includes(ref)) ref = ref.nextElementSibling;
    for (const b of list) editor.insertBefore(b, ref);
  }

  function step(dir) {
    const list = ordered(selected);
    if (!list.length || !isContiguous(list)) return;
    if (dir < 0 ? !list[0].previousElementSibling : !list[list.length - 1].nextElementSibling) return;
    snapshot();
    if (dir < 0) {
      const prev = list[0].previousElementSibling;
      if (prev) list[list.length - 1].after(prev);
    } else {
      const next = list[list.length - 1].nextElementSibling;
      if (next) list[0].before(next);
    }
    list[0].scrollIntoView({ block: 'nearest' });
    reposition();
    onChange();
  }

  function duplicate() {
    const list = ordered(selected);
    if (!list.length) return;
    snapshot();
    const clones = list.map(b => { const c = b.cloneNode(true); c.classList.remove('blk-sel', 'img-sel'); return c; });
    list[list.length - 1].after(...clones);
    select(clones);
    onChange();
  }

  /* ---------- events ---------- */
  editor.addEventListener('mousemove', e => { if (!drag) showHandle(topBlock(e.target)); });
  area.addEventListener('mouseleave', () => { if (!drag) showHandle(null); });
  editor.addEventListener('scroll', () => { scheduleLayout(); showBar(); }, { passive: true });
  window.addEventListener('resize', scheduleLayout);
  // recompute the handles on every content change or image load
  new MutationObserver(scheduleLayout).observe(editor, { childList: true, subtree: true, characterData: true });
  editor.addEventListener('load', scheduleLayout, true);
  new ResizeObserver(scheduleLayout).observe(area);
  document.addEventListener('selectionchange', () => {
    const n = getSelection().anchorNode;
    if (n && editor.contains(n) && !drag) showHandle(topBlock(n)); // on touch the handle follows the caret
  });
  editor.addEventListener('mousedown', () => { if (selected.length) clear(); });

  bar.addEventListener('mousedown', e => e.preventDefault());
  bar.addEventListener('click', e => {
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'del') deleteSelected();
    else if (act === 'dup') duplicate();
    else if (act === 'up') step(-1);
    else if (act === 'down') step(1);
    else if (act) onAction(act, ordered(selected));
  });

  // Ctrl+Z undoes the last block operation (if you haven't typed since)
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && undoStack.length &&
        (selected.length || editor.contains(document.activeElement) || document.activeElement === editor)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      undo();
    }
  }, true);
  editor.addEventListener('beforeinput', e => {
    if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') undoStack = [];
  });

  document.addEventListener('keydown', e => {
    if (!selected.length || !area.isConnected || area.offsetParent === null) return;
    if (e.target.closest?.('input, textarea, select, dialog')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); }
    else if (e.key === 'Escape') { e.preventDefault(); clear(); }
    else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); }
    else if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) clear();
  }, true);

  // Dragging (mouse and touch through pointer events)
  layer.addEventListener('pointerdown', e => {
    const h = e.target.closest('.blk-handle');
    const block = h && handleBlock.get(h);
    if (!block || !editor.contains(block)) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    showHandle(block);
    drag = { handle: h, block, y: e.clientY, active: false, ref: undefined, mods: { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey } };
  });
  layer.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.active && Math.abs(e.clientY - drag.y) < 5) return;
    if (!drag.active) {
      drag.active = true;
      drag.list = selected.includes(drag.block) ? ordered(selected) : [drag.block];
      if (!selected.includes(drag.block)) select([drag.block]);
      area.classList.add('blk-dragging');
    }
    // autoscroll near the edges
    const er = editor.getBoundingClientRect();
    if (e.clientY < er.top + 30) editor.scrollTop -= 12;
    else if (e.clientY > er.bottom - 30) editor.scrollTop += 12;
    const all = blocksInOrder();
    drag.ref = null;
    for (const b of all) {
      const r = b.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { drag.ref = b; break; }
    }
    const a = area.getBoundingClientRect();
    const y = drag.ref ? drag.ref.getBoundingClientRect().top - 2 : all[all.length - 1].getBoundingClientRect().bottom + 2;
    dropLine.style.top = `${y - a.top}px`;
    dropLine.style.left = `${er.left - a.left + 30}px`;
    dropLine.style.width = `${er.width - 60}px`;
    dropLine.hidden = false;
    drag.handle.style.top = `${e.clientY - a.top - 12}px`;
  });
  const endDrag = e => {
    if (!drag) return;
    const d = drag;
    drag = null;
    dropLine.hidden = true;
    area.classList.remove('blk-dragging');
    if (d.active) {
      if (d.ref !== undefined) { moveBlocks(d.list, d.ref); onChange(); }
      select(d.list);
    } else if (e.type === 'pointerup') clickHandle(d.block, d.mods);
    reposition();
  };
  layer.addEventListener('pointerup', endDrag);
  layer.addEventListener('pointercancel', endDrag);

  return {
    topBlock,
    normalize,
    clear: () => { clear(); hoverBlock = null; },
    layout: scheduleLayout,
    resetUndo: () => { undoStack = []; },
    undo,
    snapshot,                                  // to make other changes undoable (Ctrl+Z)
    selected: () => ordered(selected),
    select: list => select(list),
  };
}
