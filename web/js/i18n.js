// SecretClip — interface languages (Italian / English).
//
// The Italian text is the key: t('Sposta nel cestino') returns the Italian text itself, or its English
// translation from i18n-en.js. Placeholders {0}, {1}… are filled with the extra arguments.
// The language comes from the settings (localStorage "sc.lang": "it" | "en" | "auto");
// "auto" (default) follows the system/browser language. Changing language reloads the page.

import EN from './i18n-en.js';

const KEY = 'sc.lang';

/** Saved preference: 'auto' | 'it' | 'en'. */
export function langPref() {
  try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; }
}

function detect() {
  const p = langPref();
  if (p === 'it' || p === 'en') return p;
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language || ''];
  return String(langs[0] || '').toLowerCase().startsWith('it') ? 'it' : 'en';
}

/** Active language for this session. */
export const lang = detect();
/** Locale used for dates and numbers. */
export const locale = lang === 'it' ? 'it-IT' : 'en-GB';

const fill = (s, args) => (args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (args[i] !== undefined ? String(args[i]) : m)) : s);

/** On macOS shortcuts are shown with the Mac symbols (Ctrl+Alt+N → ⌘⌥N, Ctrl+Z → ⌘Z). */
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
export const kbd = s => (IS_MAC ? s.replace(/Ctrl\+Alt\+/g, '⌘⌥').replace(/Ctrl\+/g, '⌘').replace(/CommandOrControl\+Alt\+/g, '⌘⌥') : s.replace(/CommandOrControl\+/g, 'Ctrl+'));

/** Translate a text (Italian key) and fill the placeholders. */
export function t(key, ...args) {
  const s = lang === 'en' ? (EN[key] ?? key) : key;
  return kbd(fill(s, args));
}

/** Singular/plural: tp(n, 'one {0}', 'many {0}', ...more) → {0} = n, {1}… = more. */
export function tp(n, one, many, ...more) {
  return t(n === 1 ? one : many, n, ...more);
}

/** Change language (and reload the interface). */
export function setLang(v) {
  try { localStorage.setItem(KEY, v); } catch { /* storage not available */ }
  location.reload();
}

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
const norm = s => s.replace(/\s+/g, ' ').trim();

/**
 * Translate the static texts of a piece of DOM (index.html): text nodes and title/placeholder/aria-label/alt.
 * Leading/trailing spaces of a text node are kept.
 */
export function translateDom(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement?.closest('script, style, #editor, .note-list') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const k = norm(n.data);
    if (lang === 'it' || !k || !(k in EN)) continue;
    const lead = n.data.match(/^\s*/)[0], trail = n.data.match(/\s*$/)[0];
    n.data = lead + EN[k] + trail;
  }
  if (IS_MAC) for (const n of nodes) if (/Ctrl\+/.test(n.data)) n.data = kbd(n.data);
  for (const el of root.querySelectorAll(ATTRS.map(a => `[${a}]`).join(','))) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v) continue;
      const tr = lang !== 'it' && norm(v) in EN ? EN[norm(v)] : v;
      if (tr !== v || /Ctrl\+/.test(tr)) el.setAttribute(a, kbd(tr));
    }
  }
}
