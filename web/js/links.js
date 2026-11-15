// SecretClip — automatic links and the link context menu.
//
// - Any text starting with http:// or https:// becomes a link (while typing, when pasting,
//   when opening a note). The link is created only once you've finished typing the address
//   (space, new line or caret elsewhere), so it doesn't interrupt typing.
// - Right click on a link: open in the default browser, open with one of the installed browsers
//   (desktop app), copy, edit, remove.


import { t as T } from './i18n.js';
const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const SKIP = new Set(['A', 'PRE', 'CODE']);

/** Strip trailing punctuation ("see https://x.com/a." -> "https://x.com/a") and unbalanced brackets. */
export function trimUrl(u) {
  while (/[.,;:!?'")\]}>]$/.test(u)) {
    if (u.endsWith(')')) {
      const open = (u.match(/\(/g) || []).length, close = (u.match(/\)/g) || []).length;
      if (open >= close) break; // e.g. https://it.wikipedia.org/wiki/Roma_(città)
    }
    u = u.slice(0, -1);
  }
  return u;
}

function makeLink(url) {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener noreferrer';
  a.target = '_blank';
  return a;
}

/**
 * Turn the http(s) addresses in the text of `root` into links.
 * force=false: skip the address the caret is on (you're still typing it).
 * Returns true if it changed something.
 */
export function linkify(root, { force = false } = {}) {
  const sel = getSelection();
  const caretNode = sel.rangeCount && sel.isCollapsed ? sel.anchorNode : null;
  const caretOff = sel.anchorOffset;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      for (let p = n.parentNode; p && p !== root; p = p.parentNode) {
        if (SKIP.has(p.nodeName)) return NodeFilter.FILTER_REJECT;
      }
      URL_RE.lastIndex = 0;
      return URL_RE.test(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  let changed = false;
  let caretAfter = null;
  for (const node of nodes) {
    const matches = [];
    URL_RE.lastIndex = 0;
    let m;
    while ((m = URL_RE.exec(node.data))) {
      const url = trimUrl(m[0]);
      if (url.length > 'https://'.length) matches.push({ start: m.index, end: m.index + url.length, url });
    }
    // right to left, so the indexes of earlier matches stay valid
    for (const mt of matches.reverse()) {
      const caretInside = node === caretNode && caretOff >= mt.start && caretOff <= mt.end;
      if (caretInside && !force) continue; // address still being typed
      node.splitText(mt.end); // "live" ranges (the caret) follow the splits automatically
      const urlNode = node.splitText(mt.start);
      const a = makeLink(mt.url);
      urlNode.replaceWith(a);
      a.append(urlNode);
      changed = true;
      if (caretInside) caretAfter = a;
    }
  }
  if (caretAfter) {
    const r = document.createRange();
    r.setStartAfter(caretAfter);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  return changed;
}

/* ---------- context menu ---------- */

export function initLinkMenu(editor, { isDesktop, invoke, openDefault, onChange, toast, copy: copyFn }) {
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.hidden = true;
  document.body.append(menu);

  let browsers = null; // cache: [{ name, path }]
  let current = null;  // <a> the menu was opened on

  async function loadBrowsers() {
    if (!isDesktop) return [];
    try { browsers = await invoke('list_browsers'); } catch { browsers = browsers || []; }
    return browsers;
  }

  function close() { menu.hidden = true; current = null; }

  function item(label, onClick, cls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctx-item ' + cls;
    b.textContent = label;
    b.addEventListener('click', () => { const a = current; close(); onClick(a); });
    return b;
  }
  const sep = () => Object.assign(document.createElement('div'), { className: 'ctx-sep' });

  function build(a) {
    const href = a.getAttribute('href') || '';
    const web = /^https?:/i.test(href);
    menu.replaceChildren();
    const head = document.createElement('div');
    head.className = 'ctx-head';
    head.textContent = href.length > 60 ? href.slice(0, 57) + '…' : href;
    head.title = href;
    menu.append(head);
    menu.append(item(isDesktop ? T('🌐  Apri nel browser predefinito') : T('↗  Apri in una nuova scheda'), x => openDefault(x.href)));
    if (isDesktop && web) {
      menu.append(sep());
      const title = document.createElement('div');
      title.className = 'ctx-title';
      title.textContent = T('Apri con');
      menu.append(title);
      const list = document.createElement('div');
      menu.append(list);
      const fill = arr => {
        list.replaceChildren(...(arr.length
          ? arr.map(b => item('     ' + b.name, x => invoke('open_in_browser', { path: b.path, url: x.href })
              .catch(e => toast(String(e), 5000))))
          : [Object.assign(document.createElement('div'), { className: 'ctx-title', textContent: T('(nessun browser rilevato)') })]));
        position(); // the list can change the menu height
      };
      if (browsers) fill(browsers);
      else list.append(Object.assign(document.createElement('div'), { className: 'ctx-title', textContent: T('ricerca browser…') }));
      loadBrowsers().then(arr => { if (current === a) fill(arr); });
    }
    menu.append(sep());
    menu.append(item(T('📋  Copia link'), x => copy(x.href)));
    menu.append(item(T('✎  Modifica link…'), x => edit(x)));
    menu.append(item(T('⛓  Rimuovi link'), x => { x.replaceWith(...x.childNodes); onChange(); }, 'danger'));
  }

  let lastXY = [0, 0];
  function position() {
    const [x, y] = lastXY;
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = `${Math.max(4, Math.min(x, innerWidth - w - 4))}px`;
    menu.style.top = `${Math.max(4, y + h > innerHeight - 4 ? y - h : y)}px`;
  }

  async function copy(text) {
    if (copyFn) { await copyFn(text); return; } // "private" clipboard (automatic clearing)
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = Object.assign(document.createElement('textarea'), { value: text });
      document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    toast(T('Link copiato'));
  }

  function edit(a) {
    const old = a.getAttribute('href') || '';
    const url = prompt(T('Indirizzo del link:'), old);
    if (url == null || url.trim() === old) return;
    if (!/^(https?:|mailto:)/i.test(url.trim())) { toast(T('Indirizzo non valido (deve iniziare con http://, https:// o mailto:)'), 4000); return; }
    if (a.textContent === old) a.textContent = url.trim();
    a.setAttribute('href', url.trim());
    onChange();
  }

  editor.addEventListener('contextmenu', e => {
    const a = e.target.closest?.('a[href]');
    if (!a || !editor.contains(a)) return; // outside links: standard menu (e.g. spell checker)
    if (a.getAttribute('href').startsWith('#note:')) return; // link to a note
    e.preventDefault();
    current = a;
    lastXY = [e.clientX, e.clientY];
    build(a);
    menu.hidden = false;
    position();
  });

  // hover hint (removed right after, it doesn't end up in the note)
  editor.addEventListener('mouseover', e => {
    const a = e.target.closest?.('a[href]');
    if (a && !a.title) {
      a.title = a.getAttribute('href').startsWith('#note:')
        ? T('Collegamento a una nota · clic: apri')
        : T("{0}\nCtrl+clic: apri · Clic destro: altre opzioni", a.getAttribute('href'));
    }
  });
  editor.addEventListener('mouseout', e => {
    const a = e.target.closest?.('a[href]');
    if (a) a.removeAttribute('title');
  });

  document.addEventListener('mousedown', e => { if (!menu.hidden && !menu.contains(e.target)) close(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) close(); }, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  editor.addEventListener('scroll', close, { passive: true });

  if (isDesktop) loadBrowsers(); // preload the list
  return { close };
}
