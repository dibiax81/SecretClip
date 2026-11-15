// SecretClip — advanced search (syntax inspired by Evernote and Joplin). Italian and English names work.
//
//   word              the note contains "word" (title, text or text in images)
//   "exact phrase"    the note contains the phrase
//   -word             the note does NOT contain "word" (works with every filter: -tag:x, -is:pinned…)
//   tag:work          has the tag (also tag:"two words")
//   notebook:home     is in the notebook (path containing "home"); short form nb: (quaderno:)
//   title:minutes     the title contains "minutes" (titolo:)
//   created:2026-10   created in that period (year, year-month or day) (creata:)
//   created:>2026-10  created from October 2026 on; created:<2026-10 before October;
//                     created:<=2026-10 until the end of October
//   created:7d        created in the last 7 days; also today, yesterday, 2w, 3m
//   modified:…        like created, on the last-modified date (modificata:)
//   is:pinned | is:todo (items to check) | is:done (list all checked) | is:protected | is:reminder | is:overdue
//   has:image | has:link | has:checklist | has:tag | has:notelink | has:pdf | has:table | has:code | has:math | has:diagram
// Terms combine with AND. Case and accents don't matter.

import { lang } from './i18n.js';

export const fold = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const FIELDS = {
  tag: 'tag', tags: 'tag',
  quaderno: 'nb', nb: 'nb', notebook: 'nb',
  titolo: 'title', title: 'title', intitle: 'title',
  creata: 'created', created: 'created',
  modificata: 'updated', modified: 'updated', updated: 'updated',
  is: 'is', 'è': 'is', e: 'is',
  has: 'has', ha: 'has',
};

const IS = {
  fissata: 'pinned', fissate: 'pinned', pinned: 'pinned', pin: 'pinned',
  todo: 'todo', dafare: 'todo', 'da-fare': 'todo',
  fatta: 'done', fatte: 'done', done: 'done', completata: 'done',
  protetta: 'protected', protette: 'protected', protected: 'protected',
  scaduto: 'overdue', scaduta: 'overdue', scaduti: 'overdue', overdue: 'overdue',
  promemoria: 'reminder', reminder: 'reminder',
};
const HAS = {
  immagine: 'image', immagini: 'image', image: 'image', img: 'image', foto: 'image',
  link: 'link', url: 'link',
  lista: 'checklist', checklist: 'checklist', todo: 'checklist',
  tag: 'tag', tags: 'tag',
  collegamenti: 'notelink', collegamento: 'notelink', notelink: 'notelink', backlink: 'notelink',
  pdf: 'pdf', allegato: 'pdf', allegati: 'pdf',
  promemoria: 'reminder', reminder: 'reminder',
  tabella: 'table', tabelle: 'table', table: 'table',
  codice: 'code', code: 'code',
  formula: 'math', formule: 'math', math: 'math',
  diagramma: 'diagram', diagrammi: 'diagram', diagram: 'diagram',
};

/** Split the search into terms. Returns [{ neg, field, value, raw }]. */
export function parseQuery(q) {
  const terms = [];
  const re = /(-?)(?:([\p{L}]+):)?(?:"([^"]*)"?|(\S+))/gu;
  let m;
  while ((m = re.exec(q || ''))) {
    if (!m[0].trim()) { re.lastIndex++; continue; }
    const neg = m[1] === '-';
    let field = m[2] ? FIELDS[fold(m[2])] || FIELDS[m[2].toLowerCase()] : null;
    let value = m[3] ?? m[4] ?? '';
    if (m[2] && !field) value = m[2] + ':' + value; // unknown field (e.g. a time 10:30): plain text
    if (!value && !field) continue;
    terms.push({ neg, field: field || 'text', value, raw: m[0] });
  }
  return terms;
}

/** Plain text to search (to highlight the match in the preview). */
export function plainTerms(q) {
  return parseQuery(q).filter(t => t.field === 'text' && !t.neg && t.value).map(t => t.value);
}

const DAY = 86_400_000;

/** Convert a date value into a [start, end) range. null if invalid. */
export function parsePeriod(v, now = Date.now()) {
  const s = fold(v);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  if (s === 'oggi' || s === 'today') return [today.getTime(), today.getTime() + DAY];
  if (s === 'ieri' || s === 'yesterday') return [today.getTime() - DAY, today.getTime()];
  let m = s.match(/^(\d{1,4})(g|d|gg|giorni|days)$/);
  if (m) return [today.getTime() - (Number(m[1]) - 1) * DAY, now + DAY];
  m = s.match(/^(\d{1,3})(s|w|sett|settimane|weeks)$/);
  if (m) return [today.getTime() - (Number(m[1]) * 7 - 1) * DAY, now + DAY];
  m = s.match(/^(\d{1,3})(m|mesi|months)$/);
  if (m) { const d = new Date(today); d.setMonth(d.getMonth() - Number(m[1])); return [d.getTime(), now + DAY]; }
  m = s.match(/^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/);
  if (!m) return null;
  const y = Number(m[1]), mo = m[2] ? Number(m[2]) - 1 : null, d = m[3] ? Number(m[3]) : null;
  if (mo != null && (mo < 0 || mo > 11)) return null;
  if (d == null && mo == null) return [new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime()];
  if (d == null) return [new Date(y, mo, 1).getTime(), new Date(y, mo + 1, 1).getTime()];
  return [new Date(y, mo, d).getTime(), new Date(y, mo, d + 1).getTime()];
}

function matchDate(ts, value, now) {
  const m = value.match(/^(>=|<=|>|<|=)?(.+)$/);
  if (!m) return false;
  const p = parsePeriod(m[2], now);
  if (!p) return false;
  switch (m[1]) {
    case '>': case '>=': return ts >= p[0];
    case '<': return ts < p[0];
    case '<=': return ts < p[1];
    default: return ts >= p[0] && ts < p[1];
  }
}

/**
 * Check whether the note matches the search.
 * ctx: { text(note) -> searchable text (already "folded"), notebookName(id), html(note), now }
 */
export function matches(note, terms, ctx) {
  const now = ctx.now ?? Date.now();
  for (const t of terms) {
    const v = fold(t.value);
    let ok;
    switch (t.field) {
      case 'tag':
        ok = (note.tags || []).some(tag => v ? fold(tag) === v || fold(tag).startsWith(v + '/') : true);
        break;
      case 'nb': ok = !!v && fold(ctx.notebookName(note.notebookId)).includes(v); break;
      case 'title': ok = fold(note.title).includes(v); break;
      case 'created': ok = matchDate(note.createdAt || note.updatedAt, t.value, now); break;
      case 'updated': ok = matchDate(note.updatedAt, t.value, now); break;
      case 'is': {
        const k = IS[v];
        const html = ctx.html(note);
        if (k === 'pinned') ok = !!note.pinned;
        else if (k === 'protected') ok = !!note.protected;
        else if (k === 'overdue') ok = !!note.remindAt && !note.reminderDone && note.remindAt <= now;
        else if (k === 'reminder') ok = !!note.remindAt && !note.reminderDone;
        else if (k === 'todo') ok = checklistStats(html).open > 0;
        else if (k === 'done') { const c = checklistStats(html); ok = c.total > 0 && c.open === 0; }
        else ok = false;
        break;
      }
      case 'has': {
        const k = HAS[v];
        const html = ctx.html(note);
        if (k === 'image') ok = /<img\s/i.test(html);
        else if (k === 'link') ok = /<a\s[^>]*href="(https?|mailto):/i.test(html);
        else if (k === 'checklist') ok = /class="[^"]*checklist/.test(html);
        else if (k === 'tag') ok = (note.tags || []).length > 0;
        else if (k === 'notelink') ok = /href="#note:/.test(html);
        else if (k === 'pdf') ok = html.includes('pdf-att');
        else if (k === 'reminder') ok = !!note.remindAt;
        else if (k === 'table') ok = /<table/i.test(html);
        else if (k === 'code') ok = /<pre/i.test(html);
        else if (k === 'math') ok = html.includes('data-tex');
        else if (k === 'diagram') ok = html.includes('mermaid-block');
        else ok = false;
        break;
      }
      default: ok = ctx.text(note).includes(v);
    }
    if (ok === t.neg) return false;
  }
  return true;
}

/** Checklist items: total and still to check. */
export function checklistStats(html) {
  if (!html || !html.includes('checklist')) return { total: 0, open: 0 };
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items = [...doc.querySelectorAll('ul.checklist > li')].filter(li => li.textContent.trim());
  return { total: items.length, open: items.filter(li => !li.classList.contains('checked')).length };
}

/** Help shown by the "?" button next to the search box (in the interface language). */
const HELP_IT = [
  ['parola  "frase esatta"', 'testo nel titolo, nella nota o nelle immagini'],
  ['-parola', 'esclude (vale anche per i filtri: -tag:x)'],
  ['tag:lavoro', 'con il tag'],
  ['quaderno:casa  (nb:)', 'nel quaderno'],
  ['titolo:verbale', 'nel titolo'],
  ['creata:2026-10', 'creata a ottobre 2026 (anche 2026 o 2026-10-15)'],
  ['creata:>2026-10', 'da ottobre in poi (< prima, <= fino a fine mese)'],
  ['modificata:7g', 'ultimi 7 giorni (anche oggi, ieri, 2s, 3m)'],
  ['is:fissata  is:todo  is:fatta  is:protetta', 'stato della nota'],
  ['is:promemoria  is:scaduto', 'promemoria da fare / già scaduti'],
  ['has:immagine  has:pdf  has:link  has:lista  has:tag', 'contenuto della nota'],
  ['has:tabella  has:codice  has:formula  has:diagramma', 'elementi speciali'],
];
const HELP_EN = [
  ['word  "exact phrase"', 'text in the title, the note or the images'],
  ['-word', 'excludes (works with filters too: -tag:x)'],
  ['tag:work', 'with the tag'],
  ['notebook:home  (nb:)', 'in the notebook'],
  ['title:minutes', 'in the title'],
  ['created:2026-10', 'created in October 2026 (also 2026 or 2026-10-15)'],
  ['created:>2026-10', 'from October on (< before, <= until the end of the month)'],
  ['modified:7d', 'last 7 days (also today, yesterday, 2w, 3m)'],
  ['is:pinned  is:todo  is:done  is:protected', 'note status'],
  ['is:reminder  is:overdue', 'reminders to do / already overdue'],
  ['has:image  has:pdf  has:link  has:checklist  has:tag', 'note content'],
  ['has:table  has:code  has:math  has:diagram', 'special elements'],
];
export const HELP = lang === 'it' ? HELP_IT : HELP_EN;
