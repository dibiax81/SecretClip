// SecretClip — paste that keeps the formatting, with "paste as" options.
//
// • Formatted text (web pages, Word, Outlook, other notes): bold, italic, underline, strikethrough, colours and
//   highlights written as inline styles are turned into the note's own formatting (inline styles would be
//   removed by the sanitiser). Text copied from a code editor (monospace, white-space: pre) becomes a code block.
// • After every text paste a small bar offers: Original formatting · Plain text · Code snippet
//   (Ctrl+Shift+V pastes plain text directly). The bar disappears when you keep typing or click elsewhere.
// • Copying FROM SecretClip puts colours, highlights and code blocks as inline styles in the clipboard
//   (see portableHtml), so they keep their look when pasted into Word, Outlook, Gmail…

import { t as T } from './i18n.js';

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* ---------- colours: inline CSS → nearest class of the palette ---------- */
const TC = { red: [220, 38, 38], orange: [234, 88, 12], green: [22, 163, 74], blue: [37, 99, 235], purple: [124, 58, 237], gray: [107, 114, 128] };
const HL = { yellow: [254, 240, 138], green: [187, 247, 208], blue: [191, 219, 254], pink: [251, 207, 232], orange: [254, 215, 170] };
const probe = document.createElement('span');
function rgb(css) {
  if (!css || /transparent|inherit|initial|currentcolor|windowtext|auto/i.test(css)) return null;
  probe.style.color = ''; probe.style.color = css;
  if (!probe.style.color) return null;
  document.body.append(probe);
  const m = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g);
  probe.remove();
  if (!m) return null;
  if (m.length === 4 && Number(m[3]) < 0.2) return null;
  return m.slice(0, 3).map(Number);
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sat = c => Math.max(...c) - Math.min(...c);
const lum = c => (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000;
function nearest(c, pal) {
  let best = null, bd = Infinity;
  for (const [k, v] of Object.entries(pal)) { const d = dist(c, v); if (d < bd) { bd = d; best = k; } }
  return best;
}
function textColorClass(css) {
  const c = rgb(css);
  if (!c) return null;
  if (sat(c) < 40) return lum(c) > 90 && lum(c) < 170 ? 'tc-gray' : null; // black/white/dark grey: normal text
  return 'tc-' + nearest(c, TC);
}
function hlClass(css) {
  const c = rgb(css);
  if (!c || (sat(c) < 25 && lum(c) > 200)) return null; // white / very light grey backgrounds: no highlight
  if (sat(c) < 25) return null;
  return 'hl-' + nearest(c, HL);
}

/** Inline styles of pasted HTML → tags and classes the note keeps. */
export function richHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, meta, link, title, xml, o\\:p').forEach(e => e.remove());
  // code copied from an editor (VS Code, IDEs, GitHub): monospace container that keeps the spaces → code block
  const isCodeBox = el => {
    const st = (el.getAttribute('style') || '').toLowerCase();
    return /white-space:\s*pre/.test(st) && /(mono|consolas|courier|menlo|monaco|fira|jetbrains|cascadia)/.test(st + ' ' + (el.style?.fontFamily || ''));
  };
  for (const box of [...doc.body.querySelectorAll('div, pre, td')].filter(isCodeBox)) {
    if (box.closest('pre') && box.tagName !== 'PRE') continue;
    const lines = box.children.length && [...box.children].every(c => c.tagName === 'DIV' || c.tagName === 'BR')
      ? [...box.children].map(c => (c.tagName === 'BR' ? '' : c.textContent))
      : [box.textContent];
    const pre = doc.createElement('pre');
    pre.textContent = lines.join('\n').replace(/ /g, ' ');
    box.replaceWith(pre);
  }
  // inline styles → <b>/<i>/<u>/<s>/<mark class="hl-…">/<span class="tc-…">
  for (const el of [...doc.body.querySelectorAll('[style]')].reverse()) {
    if (el.closest('pre')) continue;
    const s = el.style;
    const wraps = [];
    const fw = s.fontWeight;
    if ((fw === 'bold' || Number(fw) >= 600) && !el.closest('b, strong, h1, h2, h3, h4, th')) wraps.push(['b']);
    if (s.fontStyle === 'italic' && !el.closest('i, em')) wraps.push(['i']);
    const deco = (s.textDecorationLine || s.textDecoration || '').toLowerCase();
    if (deco.includes('underline') && !el.closest('u, a')) wraps.push(['u']);
    if (deco.includes('line-through') && !el.closest('s, strike, del')) wraps.push(['s']);
    const tc = textColorClass(s.color);
    if (tc && !el.closest('a')) wraps.push(['span', tc]);
    const hl = hlClass(s.backgroundColor || s.background);
    if (hl && !/^(TABLE|TBODY|TR|TD|TH|BODY)$/.test(el.tagName)) wraps.push(['mark', hl]);
    if (s.fontFamily && /(mono|consolas|courier|menlo|monaco)/i.test(s.fontFamily) && el.tagName === 'SPAN' && !el.closest('code')) wraps.push(['code']);
    if (!wraps.length) continue;
    // wrap the content (not the element: block elements stay blocks)
    let inner = doc.createDocumentFragment();
    inner.append(...el.childNodes);
    for (const [tag, cls] of wraps) {
      const w = doc.createElement(tag);
      if (cls) w.className = cls;
      w.append(inner);
      inner = w;
    }
    el.append(inner);
  }
  // Word: "MsoListParagraph" paragraphs with fake bullets stay paragraphs, but lose the bullet glyph spans
  doc.querySelectorAll('span[style*="mso-list"]').forEach(e => e.remove());
  return doc.body.innerHTML;
}

/** Plain text that looks like source code (indentation, braces, semicolons). */
export function looksLikeCode(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return false;
  const indented = lines.filter(l => /^(\t| {2,})\S/.test(l)).length;
  const codey = lines.filter(l => /[{};]\s*$|^\s*(def|class|function|const|let|var|if|for|while|return|import|#include|SELECT|FROM|<\/?\w+)/i.test(l)).length;
  return indented >= 1 && codey >= 1 || codey >= Math.ceil(lines.length / 2);
}

/** Copy of the selected HTML with the note's classes as inline styles (for other apps). */
export function portableHtml(html) {
  if (!html) return html;
  const box = document.createElement('div');
  box.innerHTML = html;
  const HLC = { yellow: '#FEF08A', green: '#BBF7D0', blue: '#BFDBFE', pink: '#FBCFE8', orange: '#FED7AA' };
  const TCC = { red: '#DC2626', orange: '#EA580C', green: '#16A34A', blue: '#2563EB', purple: '#7C3AED', gray: '#6B7280' };
  box.querySelectorAll('mark[class^="hl-"]').forEach(m => { m.style.backgroundColor = HLC[m.className.slice(3)] || '#FEF08A'; m.style.color = 'inherit'; });
  box.querySelectorAll('span[class^="tc-"]').forEach(s => { s.style.color = TCC[s.className.slice(3)] || ''; });
  box.querySelectorAll('pre').forEach(p => {
    p.style.cssText = 'font-family:Consolas,"SF Mono",Menlo,monospace;font-size:10.5pt;background:#F6F8FA;border:1px solid #E5E7EB;border-radius:6px;padding:10px 12px;white-space:pre-wrap;';
    p.querySelectorAll('[class]').forEach(e => e.removeAttribute('class'));
  });
  box.querySelectorAll('code').forEach(c => { if (!c.closest('pre')) c.style.cssText = 'font-family:Consolas,"SF Mono",Menlo,monospace;background:#F3F4F6;padding:1px 4px;border-radius:4px;'; });
  box.querySelectorAll('blockquote').forEach(b => { b.style.cssText = 'border-left:3px solid #D1D5DB;margin:6px 0;padding:2px 12px;color:#4B5563;'; });
  box.querySelectorAll('.secret').forEach(s => { s.textContent = '🔒'; });
  box.querySelectorAll('[contenteditable]').forEach(e => e.removeAttribute('contenteditable'));
  return box.innerHTML;
}

export function initPaste(ctx) {
  const { editor, sanitize, onChange, linkify, renderEmbeds } = ctx;
  const bar = document.getElementById('paste-bar');
  let last = null;   // { text, html, mode }
  let plainNext = false;
  let hideT = null;

  // Ctrl+Shift+V: paste as plain text
  editor.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'V' || e.key === 'v' || e.code === 'KeyV')) plainNext = true;
  }, true);

  // "Paste as": the editor before the paste is kept (with a marker at the caret) so the paste can be
  // redone in another mode.
  let before = null;
  function keepBefore() {
    const sel = getSelection();
    if (!sel.rangeCount) { before = null; return; }
    if (!sel.isCollapsed) document.execCommand('delete');
    const r = sel.getRangeAt(0);
    const m = document.createElement('span');
    m.className = 'pm-caret';
    r.insertNode(m);
    before = editor.innerHTML;
    const p = m.parentNode;
    m.remove();
    p?.normalize();
    // caret back where it was
    const r2 = document.createRange();
    if (p) { r2.setStart(r.startContainer, r.startOffset); r2.collapse(true); sel.removeAllRanges(); sel.addRange(r2); }
  }
  function restoreBefore() {
    if (before == null) return false;
    editor.innerHTML = before;
    const m = editor.querySelector('.pm-caret');
    if (!m) return false;
    const r = document.createRange();
    r.setStartBefore(m); r.collapse(true);
    const p = m.parentNode;
    m.remove();
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    if (p && p !== editor && !p.childNodes.length) p.append(document.createElement('br'));
    return true;
  }
  /** Top-level block of the editor that contains the caret. */
  function caretBlock() {
    let n = getSelection().anchorNode;
    while (n && n.parentNode !== editor) n = n.parentNode;
    return n;
  }
  function insertCode(text) {
    const pre = document.createElement('pre');
    pre.textContent = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '') || '\n';
    const block = caretBlock();
    const sel = getSelection();
    if (!block || block.nodeType !== 1) editor.append(pre);
    else if (!block.textContent.trim() && !block.querySelector('img, pre, table, hr')) block.replaceWith(pre);
    else {
      // the text after the caret moves below the code block
      const r = sel.getRangeAt(0).cloneRange();
      r.setEndAfter(block.lastChild || block);
      const tail = r.extractContents();
      const after = block.cloneNode(false);
      after.append(tail);
      block.after(pre);
      if (after.textContent.trim() || after.querySelector('img')) pre.after(after);
      if (!block.textContent.trim() && !block.querySelector('img')) block.replaceWith(pre);
    }
    let next = pre.nextElementSibling;
    if (!next) { next = document.createElement('p'); next.append(document.createElement('br')); pre.after(next); }
    const r = document.createRange(); r.setStart(next, 0); r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
    renderEmbeds();
    return pre;
  }
  function insert(mode, text, html) {
    if (mode === 'code') insertCode(text);
    else if (mode === 'plain' || !html) document.execCommand('insertText', false, text.replace(/\r\n?/g, '\n'));
    else {
      const clean = sanitize(richHtml(html));
      const tmp = document.createElement('div'); tmp.innerHTML = clean;
      const kids = [...tmp.children];
      // only code (e.g. copied from VS Code): code block, without merging its first line into the paragraph
      if (kids.length && kids.every(k => k.tagName === 'PRE') && !tmp.textContent.replace(kids.map(k => k.textContent).join(''), '').trim()) insertCode(kids.map(k => k.textContent).join('\n'));
      else document.execCommand('insertHTML', false, clean);
    }
    setTimeout(() => { if (linkify(editor, { force: true })) onChange(); }, 0);
    onChange();
  }
  function hideBar() {
    clearTimeout(hideT);
    bar.hidden = true;
    last = null; before = null;
  }
  function showBar() {
    if (!last) return;
    const sel = getSelection();
    let r = sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
    const box = editor.getBoundingClientRect();
    if (!r || (!r.top && !r.left)) r = { bottom: box.top + 40, left: box.left + 40 };
    bar.hidden = false;
    bar.querySelectorAll('button[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === last.mode));
    bar.querySelector('[data-mode="original"]').hidden = !last.html;
    const top = Math.min(Math.max(r.bottom + 8, box.top + 4), innerHeight - 50);
    bar.style.top = `${top}px`;
    bar.style.left = `${Math.max(box.left + 8, Math.min(r.left, innerWidth - bar.offsetWidth - 8))}px`;
    clearTimeout(hideT);
    hideT = setTimeout(hideBar, 12_000);
  }
  function switchMode(mode) {
    if (!last || mode === last.mode) return;
    ctx.snapshot();
    const keep = last;
    if (!restoreBefore()) { hideBar(); return; }
    keep.mode = mode;
    last = keep;
    insert(mode, keep.text, keep.html);
    showBar();
  }
  bar.addEventListener('mousedown', e => e.preventDefault());
  bar.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.mode) switchMode(b.dataset.mode);
    else hideBar();
  });
  editor.addEventListener('keydown', e => { if (!bar.hidden && !['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) hideBar(); });
  editor.addEventListener('input', e => { if (!bar.hidden && e.inputType && !e.inputType.startsWith('insertFromPaste') && e.inputType !== 'insertText' && e.inputType !== 'insertHTML') hideBar(); });
  document.addEventListener('mousedown', e => { if (!bar.hidden && !bar.contains(e.target)) hideBar(); }, true);

  /** Called by the editor's paste handler for text pastes. Returns true if handled. */
  function handle(e) {
    const dt = e.clipboardData;
    if (!dt) return false;
    const text = dt.getData('text/plain') || '';
    const html = dt.getData('text/html') || '';
    if (!text && !html) return false;
    // inside a code block: always plain text (the browser would paste formatting into the code)
    const anchor = getSelection().anchorNode;
    const inPre = anchor && (anchor.nodeType === 3 ? anchor.parentElement : anchor)?.closest('pre');
    e.preventDefault();
    if (!bar.hidden) hideBar();
    if (inPre) { document.execCommand('insertText', false, text); onChange(); plainNext = false; return true; }
    let mode = plainNext ? 'plain' : html ? 'original' : 'plain';
    if (html && /<pre[\s>]/i.test(richHtml(html)) && !/<(p|h\d|li|table)[\s>]/i.test(html)) mode = 'original'; // already a code block
    else if (!html && looksLikeCode(text)) mode = 'code';
    plainNext = false;
    last = { text: text || new DOMParser().parseFromString(html, 'text/html').body.textContent, html, mode };
    ctx.snapshot();
    keepBefore();
    insert(mode, last.text, html);
    // the bar only when there is a real choice (formatting, several lines or a longer text)
    if (html || last.text.length > 40 || /\n/.test(last.text)) requestAnimationFrame(showBar);
    else { last = null; before = null; }
    return true;
  }
  return { handle, hideBar: () => hideBar() };
}
