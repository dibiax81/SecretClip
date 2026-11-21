// SecretClip — editor extras: find & replace, note outline, highlighter / text colour,
// focus mode, print / PDF of a single note, full-screen image viewer.
//
// Everything works on the live editor (#editor); changes go through ctx.onChange() (autosave)
// and ctx.snapshot() (so Ctrl+Z can undo a replace or a colour change).

import { t as T, tp as Tp } from './i18n.js';
import { icon } from './icons.js';

const $ = s => document.querySelector(s);

export function initFeatures(ctx) {
  const { editor, onChange, snapshot, toast, currentNote } = ctx;
  const area = editor; // the editor itself is the scrolling element

  /* ================================================================================
   * Find & replace (Ctrl+F / Ctrl+H)
   * Matches are painted with the CSS Custom Highlight API when available (no DOM changes);
   * otherwise the current match is simply selected.
   * ================================================================================ */
  const bar = $('#find-bar');
  const fIn = $('#find-input'), rIn = $('#replace-input'), fCount = $('#find-count');
  const HL = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
  let matches = [], cur = -1;

  /** Text nodes of the editor that can be edited (not inside formulas, diagrams, PDFs, secrets…). */
  function textNodes() {
    const out = [];
    const w = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.parentElement?.closest('[contenteditable="false"], .secret, .ocr-text') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    while (w.nextNode()) out.push(w.currentNode);
    return out;
  }
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function regex() {
    const q = fIn.value;
    if (!q) return null;
    const flags = $('#find-case').classList.contains('on') ? 'g' : 'gi';
    const body = escRe(q);
    return new RegExp($('#find-word').classList.contains('on') ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body, flags + 'u');
  }
  function search(keepIndex = false) {
    const re = regex();
    matches = [];
    if (re) {
      for (const node of textNodes()) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(node.data))) {
          if (!m[0].length) { re.lastIndex++; continue; }
          const r = document.createRange();
          r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length);
          matches.push(r);
        }
      }
    }
    if (!keepIndex) cur = matches.length ? 0 : -1;
    else cur = matches.length ? Math.min(Math.max(cur, 0), matches.length - 1) : -1;
    paint();
  }
  function paint(scroll = true) {
    if (HL) {
      CSS.highlights.set('sc-find', new Highlight(...matches));
      if (cur >= 0) CSS.highlights.set('sc-find-cur', new Highlight(matches[cur])); else CSS.highlights.delete('sc-find-cur');
    }
    fCount.textContent = !fIn.value ? '' : matches.length ? `${cur + 1}/${matches.length}` : T('Nessun risultato');
    fCount.classList.toggle('none', !!fIn.value && !matches.length);
    if (cur >= 0 && scroll) {
      const rect = matches[cur].getBoundingClientRect(), box = area.getBoundingClientRect();
      if (rect.top < box.top + 40 || rect.bottom > box.bottom - 40) area.scrollTop += rect.top - box.top - box.height / 3;
      if (!HL) { const s = getSelection(); s.removeAllRanges(); s.addRange(matches[cur]); }
    }
  }
  function clearPaint() { if (HL) { CSS.highlights.delete('sc-find'); CSS.highlights.delete('sc-find-cur'); } }
  function step(d) {
    if (!matches.length) return;
    cur = (cur + d + matches.length) % matches.length;
    paint();
  }
  function openFind(replace = false) {
    if ($('#editor-wrap').hidden || !currentNote()) return;
    const sel = getSelection();
    const picked = sel.rangeCount && editor.contains(sel.anchorNode) ? sel.toString() : '';
    if (picked && !picked.includes('\n') && picked.length < 200) fIn.value = picked;
    bar.hidden = false;
    bar.classList.toggle('with-replace', replace || bar.classList.contains('with-replace'));
    (replace && fIn.value ? rIn : fIn).focus();
    fIn.select();
    search();
  }
  function closeFind() {
    bar.hidden = true;
    clearPaint();
    matches = []; cur = -1;
  }
  function replaceOne() {
    if (cur < 0) { search(); if (cur < 0) return; }
    snapshot();
    const r = matches[cur];
    r.deleteContents();
    if (rIn.value) r.insertNode(document.createTextNode(rIn.value));
    editor.normalize();
    onChange();
    search(true);
  }
  function replaceAll() {
    search();
    if (!matches.length) return;
    snapshot();
    const n = matches.length;
    // from the last one, so the offsets of the earlier matches stay valid
    for (let i = matches.length - 1; i >= 0; i--) {
      matches[i].deleteContents();
      if (rIn.value) matches[i].insertNode(document.createTextNode(rIn.value));
    }
    editor.normalize();
    onChange();
    search();
    toast(Tp(n, '{0} sostituzione', '{0} sostituzioni'), 5000, ctx.undo ? { label: T('Annulla'), fn: () => { ctx.undo(); search(); } } : null);
  }
  fIn.addEventListener('input', () => search());
  fIn.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  });
  rIn.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); (e.ctrlKey || e.metaKey) && e.altKey ? replaceAll() : replaceOne(); }
  });
  bar.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); editor.focus(); } });
  $('#find-prev').addEventListener('click', () => step(-1));
  $('#find-next').addEventListener('click', () => step(1));
  $('#find-close').addEventListener('click', closeFind);
  $('#find-toggle-replace').addEventListener('click', () => { bar.classList.toggle('with-replace'); if (bar.classList.contains('with-replace')) rIn.focus(); });
  $('#replace-one').addEventListener('click', replaceOne);
  $('#replace-all').addEventListener('click', replaceAll);
  for (const b of [$('#find-case'), $('#find-word')]) b.addEventListener('click', () => { b.classList.toggle('on'); search(); fIn.focus(); });
  // the text changed: recompute the matches (the old ranges may point to removed nodes)
  let refindT;
  editor.addEventListener('input', () => { if (!bar.hidden) { clearTimeout(refindT); refindT = setTimeout(() => { search(true); }, 250); } });

  /* ================================================================================
   * Outline of the note: the H1/H2/H3 headings, click to jump
   * ================================================================================ */
  const outline = $('#outline');
  const OUT_KEY = 'sc.outline';
  function renderOutline() {
    if (outline.hidden) return;
    const hs = [...editor.querySelectorAll('h1, h2, h3')].filter(h => h.textContent.trim());
    const list = outline.querySelector('.outline-list');
    list.replaceChildren();
    if (!hs.length) {
      list.append(Object.assign(document.createElement('div'), { className: 'outline-empty', textContent: T('Nessun titolo. Usa H1 o H2 per creare l\'indice.') }));
      return;
    }
    for (const h of hs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'outline-item lv' + h.tagName[1];
      b.textContent = h.textContent.trim();
      b.addEventListener('click', () => {
        area.scrollTo({ top: area.scrollTop + h.getBoundingClientRect().top - area.getBoundingClientRect().top - 12, behavior: 'smooth' });
        const r = document.createRange(); r.selectNodeContents(h); r.collapse(false);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        h.classList.add('flash'); setTimeout(() => h.classList.remove('flash'), 900);
      });
      list.append(b);
    }
  }
  function setOutline(on) {
    outline.hidden = !on;
    $('#editor-pane').classList.toggle('with-outline', on);
    try { localStorage.setItem(OUT_KEY, on ? '1' : '0'); } catch { /* storage not available */ }
    renderOutline();
  }
  const toggleOutline = () => setOutline(outline.hidden);
  $('#outline-close').addEventListener('click', () => setOutline(false));
  let outT;
  editor.addEventListener('input', () => { if (!outline.hidden) { clearTimeout(outT); outT = setTimeout(renderOutline, 300); } });
  try { if (localStorage.getItem(OUT_KEY) === '1') setOutline(true); } catch { /* storage not available */ }

  /* ================================================================================
   * Highlighter and text colour
   * execCommand applies a "sentinel" colour (so it works across paragraphs, list items…), then the
   * sentinel spans become <mark class="hl-…"> / <span class="tc-…">: classes, so they follow the theme
   * and survive the sanitiser (inline styles are removed).
   * ================================================================================ */
  const HLS = ['yellow', 'green', 'blue', 'pink', 'orange'];
  const TCS = ['red', 'orange', 'green', 'blue', 'purple', 'gray'];
  const SENT = 'rgb(1, 2, 3)';
  let savedRange = null;
  const keepRange = () => {
    const s = getSelection();
    savedRange = s.rangeCount && editor.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
  };
  const restoreRange = () => {
    if (!savedRange) return false;
    editor.focus();
    const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange);
    return true;
  };
  const unwrap = node => node.replaceWith(...node.childNodes);
  function sentinelSpans(prop) {
    return [...editor.querySelectorAll('span[style], font')].filter(s =>
      prop === 'bg' ? s.style.backgroundColor === SENT : (s.style.color === SENT || s.getAttribute('color') === '#010203'));
  }
  function applyColor(kind, name) {
    if (!restoreRange() || savedRange.collapsed) { toast(T('Seleziona prima il testo da colorare')); return; }
    snapshot();
    const range = savedRange.cloneRange();
    const cls = kind === 'bg' ? 'mark' : 'span';
    const prefix = kind === 'bg' ? 'hl-' : 'tc-';
    // remove the colour already present on the selected text
    for (const m of [...editor.querySelectorAll(kind === 'bg' ? 'mark' : 'span[class^="tc-"], span[class*=" tc-"]')]) {
      if (range.intersectsNode(m) && fullyInside(range, m)) unwrap(m);
    }
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(kind === 'bg' ? 'hiliteColor' : 'foreColor', false, SENT);
    document.execCommand('styleWithCSS', false, false);
    for (const s of sentinelSpans(kind)) {
      if (!name) { unwrap(s); continue; }
      const neu = document.createElement(cls);
      neu.className = prefix + name;
      neu.append(...s.childNodes);
      s.replaceWith(neu);
      // nested marks of the same kind inside the new one are redundant
      neu.querySelectorAll(kind === 'bg' ? 'mark' : 'span[class^="tc-"]').forEach(unwrap);
    }
    if (!name) {
      // "no colour": also unwrap the marks only partially selected
      for (const m of [...editor.querySelectorAll(kind === 'bg' ? 'mark' : 'span[class^="tc-"]')]) if (range.intersectsNode(m)) unwrap(m);
    }
    // execCommand may leave empty style attributes behind
    editor.querySelectorAll('span[style=""], span:not([class]):not([style]):not([data-secret])').forEach(s => { if (!s.attributes.length) unwrap(s); });
    editor.normalize();
    onChange();
  }
  function fullyInside(range, node) {
    const r = document.createRange(); r.selectNodeContents(node);
    return range.compareBoundaryPoints(Range.START_TO_START, r) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, r) >= 0;
  }
  const pop = $('#color-pop');
  function buildColorPop() {
    const row = (title, kind, names, prefix) => {
      const wrap = document.createElement('div');
      wrap.className = 'color-row';
      const lab = Object.assign(document.createElement('div'), { className: 'ctx-title', textContent: title });
      const sw = document.createElement('div'); sw.className = 'swatches';
      for (const n of names) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'sw ' + prefix + n; b.title = T(COLOR_NAMES[n]); b.setAttribute('aria-label', b.title);
        b.textContent = kind === 'fg' ? 'A' : '';
        b.addEventListener('click', () => { pop.hidden = true; applyColor(kind, n); });
        sw.append(b);
      }
      const none = document.createElement('button');
      none.type = 'button'; none.className = 'sw none'; none.title = kind === 'bg' ? T('Nessuna evidenziazione') : T('Colore normale');
      none.append(icon('eraser', 14));
      none.addEventListener('click', () => { pop.hidden = true; applyColor(kind, null); });
      sw.append(none);
      wrap.append(lab, sw);
      return wrap;
    };
    pop.replaceChildren(row(T('Evidenziatore'), 'bg', HLS, 'hl-'), row(T('Colore del testo'), 'fg', TCS, 'tc-'));
  }
  const COLOR_NAMES = { yellow: 'Giallo', green: 'Verde', blue: 'Blu', pink: 'Rosa', orange: 'Arancione', red: 'Rosso', purple: 'Viola', gray: 'Grigio' };
  buildColorPop();
  pop.addEventListener('mousedown', e => e.preventDefault()); // keeps the editor selection
  $('#btn-color').addEventListener('click', e => {
    keepRange();
    if (!pop.hidden) { pop.hidden = true; return; }
    const r = e.currentTarget.getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = `${Math.max(6, Math.min(r.left, innerWidth - pop.offsetWidth - 6))}px`;
    pop.style.top = `${r.bottom + 6}px`;
  });
  document.addEventListener('mousedown', e => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('#btn-color')) pop.hidden = true; }, true);
  // Ctrl+Shift+H: yellow highlighter on the selection
  editor.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') { e.preventDefault(); keepRange(); applyColor('bg', 'yellow'); }
  });

  /* ================================================================================
   * Focus mode: only the editor, centred (Ctrl+Shift+F, Esc to leave)
   * ================================================================================ */
  const app = $('#screen-app');
  function setFocus(on) {
    app.classList.toggle('focus-mode', on);
    const b = $('#btn-focus');
    b.replaceChildren(icon(on ? 'minimize' : 'maximize', 18));
    b.title = on ? T('Esci dalla modalità concentrazione (Esc)') : T('Modalità concentrazione (Ctrl+Shift+F)');
    b.classList.toggle('on', on);
  }
  const toggleFocus = () => setFocus(!app.classList.contains('focus-mode'));
  $('#btn-focus').addEventListener('click', toggleFocus);

  /* ================================================================================
   * Print / save as PDF (only the open note)
   * ================================================================================ */
  function printNote() {
    const n = currentNote();
    if (!n || $('#editor-wrap').hidden || !$('#note-locked').hidden) { toast(T('Apri una nota da stampare')); return; }
    const box = $('#print-area');
    const body = editor.cloneNode(true);
    body.removeAttribute('contenteditable'); body.removeAttribute('id');
    body.className = 'editor print-body';
    body.querySelectorAll('[contenteditable]').forEach(x => x.removeAttribute('contenteditable'));
    body.querySelectorAll('.blk-sel, .img-sel').forEach(x => x.classList.remove('blk-sel', 'img-sel'));
    // encrypted text stays hidden in print too
    body.querySelectorAll('.secret').forEach(x => { x.textContent = '🔏 ' + T('testo cifrato'); });
    const title = document.createElement('h1');
    title.className = 'print-title';
    title.textContent = $('#note-title').value || T('Senza titolo');
    const meta = document.createElement('div');
    meta.className = 'print-meta';
    meta.textContent = [ctx.notebookName(n), ...(n.tags || []).map(t => '#' + t), ctx.fmtDate(n.updatedAt)].filter(Boolean).join(' · ');
    box.replaceChildren(title, meta, body);
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); box.replaceChildren(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    const old = document.title;
    document.title = title.textContent; // default file name of "Save as PDF"
    try { window.print(); } finally { document.title = old; setTimeout(() => { if (document.body.classList.contains('printing') && !matchMedia('print').matches) done(); }, 1500); }
  }

  /* ================================================================================
   * Full-screen image viewer: double-click an image (wheel/pinch = zoom, drag = move, ←/→ = other images)
   * ================================================================================ */
  const lb = $('#lightbox'), lbImg = $('#lightbox-img');
  let imgs = [], idx = 0, z = 1, tx = 0, ty = 0;
  const applyT = () => { lbImg.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`; $('#lb-zoom').textContent = Math.round(z * 100) + '%'; };
  function show(i) {
    idx = (i + imgs.length) % imgs.length;
    lbImg.src = imgs[idx].src;
    z = 1; tx = 0; ty = 0; applyT();
    $('#lb-count').textContent = imgs.length > 1 ? `${idx + 1} / ${imgs.length}` : '';
    lb.classList.toggle('multi', imgs.length > 1);
  }
  function openLightbox(img) {
    imgs = [...editor.querySelectorAll('img')].filter(i => i.src.startsWith('data:') || i.src.startsWith('blob:'));
    if (!imgs.length) return;
    lb.hidden = false;
    show(Math.max(0, imgs.indexOf(img)));
    lb.focus();
  }
  const closeLightbox = () => { lb.hidden = true; lbImg.removeAttribute('src'); };
  const zoomBy = (f, cx = innerWidth / 2, cy = innerHeight / 2) => {
    const nz = Math.min(8, Math.max(0.2, z * f));
    // zoom around the pointer
    tx = cx - innerWidth / 2 - (cx - innerWidth / 2 - tx) * (nz / z);
    ty = cy - innerHeight / 2 - (cy - innerHeight / 2 - ty) * (nz / z);
    z = nz; applyT();
  };
  editor.addEventListener('dblclick', e => { if (e.target.tagName === 'IMG') { e.preventDefault(); openLightbox(e.target); } });
  lb.addEventListener('wheel', e => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }, { passive: false });
  let drag = null;
  lbImg.addEventListener('pointerdown', e => { e.preventDefault(); drag = { x: e.clientX - tx, y: e.clientY - ty }; lbImg.setPointerCapture(e.pointerId); lbImg.classList.add('grab'); });
  lbImg.addEventListener('pointermove', e => { if (drag) { tx = e.clientX - drag.x; ty = e.clientY - drag.y; applyT(); } });
  lbImg.addEventListener('pointerup', () => { drag = null; lbImg.classList.remove('grab'); });
  lbImg.addEventListener('dblclick', e => { if (z === 1) zoomBy(2.5, e.clientX, e.clientY); else { z = 1; tx = ty = 0; applyT(); } });
  lb.addEventListener('click', e => { if (e.target === lb) closeLightbox(); });
  $('#lb-close').addEventListener('click', closeLightbox);
  $('#lb-in').addEventListener('click', () => zoomBy(1.25));
  $('#lb-out').addEventListener('click', () => zoomBy(1 / 1.25));
  $('#lb-fit').addEventListener('click', () => { z = 1; tx = ty = 0; applyT(); });
  $('#lb-prev').addEventListener('click', () => show(idx - 1));
  $('#lb-next').addEventListener('click', () => show(idx + 1));
  lb.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
    else if (e.key === 'ArrowLeft' && imgs.length > 1) show(idx - 1);
    else if (e.key === 'ArrowRight' && imgs.length > 1) show(idx + 1);
    else if (e.key === '+' || e.key === '=') zoomBy(1.25);
    else if (e.key === '-') zoomBy(1 / 1.25);
    else if (e.key === '0') { z = 1; tx = ty = 0; applyT(); }
  });

  /* ================================================================================
   * "More" menu of the note and keyboard shortcuts
   * ================================================================================ */
  $('#btn-more').addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    ctx.showMenu(r.right - 260, r.bottom + 4, [
      { label: T('🔍  Cerca e sostituisci   Ctrl+H'), fn: () => openFind(true) },
      { label: (outline.hidden ? '☰  ' : '✓  ') + T('Indice della nota'), fn: toggleOutline },
      { label: T('⛶  Modalità concentrazione   Ctrl+Shift+F'), fn: toggleFocus },
      '-',
      { label: T('🖨  Stampa / salva in PDF   Ctrl+P'), fn: printNote },
      ...(ctx.moreItems ? ctx.moreItems() : []),
    ]);
  });

  document.addEventListener('keydown', e => {
    if (!ctx.unlocked()) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const inNote = !$('#editor-wrap').hidden && !document.querySelector('dialog[open]');
    if (mod && !e.shiftKey && !e.altKey && k === 'f' && inNote && $('#editor-pane').contains(document.activeElement)) { e.preventDefault(); openFind(false); }
    else if (mod && !e.shiftKey && !e.altKey && k === 'h' && inNote) { e.preventDefault(); openFind(true); }
    else if (mod && !e.shiftKey && !e.altKey && k === 'p' && inNote) { e.preventDefault(); printNote(); }
    else if (mod && e.shiftKey && !e.altKey && (k === 'f' || e.code === 'KeyF')) { e.preventDefault(); toggleFocus(); }
    else if (mod && e.shiftKey && !e.altKey && (k === 'o' || e.code === 'KeyO') && inNote) { e.preventDefault(); toggleOutline(); }
    else if (e.key === 'Escape' && app.classList.contains('focus-mode') && bar.hidden && lb.hidden && !document.querySelector('dialog[open]')) setFocus(false);
  });

  return {
    /** A new note was opened: refresh what depends on its content. */
    noteOpened() { renderOutline(); if (!bar.hidden) search(); },
    noteClosed() { closeFind(); renderOutline(); },
    closeAll() { closeFind(); closeLightbox(); setFocus(false); pop.hidden = true; },
    printNote, openFind,
  };
}
