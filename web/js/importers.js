// SecretClip — import from Evernote (.enex), Joplin (.jex), Markdown (.md, also inside .zip) and Markdown export.
//
// The importers return a neutral structure:
//   { notebooks: [{ key, name, parentKey }], notes: [{ key, title, html, tags, createdAt, updatedAt,
//     notebookKey, remindAt, attachments: [{ ref, name, mime, bytes }] }], skipped: [text] }
// In the HTML: images already as data: URLs; PDFs as <div class="pdf-att" data-att-ref="REF">;
// links between notes as href="#note-ref:KEY". The app creates the ids, stores the attachments and
// replaces the references.


import { t as T } from './i18n.js';
let fflateP, markedP;
const loadFflate = () => (fflateP ||= import('../vendor/fflate/fflate.mjs'));
const loadMarked = () => (markedP ||= import('../vendor/marked/marked.mjs').then(m => m.marked));

const dec = new TextDecoder();
const IMG_MIME = /^image\/(png|jpe?g|gif|webp)$/i;
const extMime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(str) {
  const bin = atob(str.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const dataUrl = (mime, bytes) => `data:${mime};base64,${b64(bytes)}`;
const escHtml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let refN = 0;
const newRef = () => 'r' + (++refN) + Math.random().toString(36).slice(2, 7);

/* ---------- MD5 (Evernote identifies attachments by the MD5 of their content) ---------- */
export function md5(bytes) {
  const K = new Uint32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32);
  const len = bytes.length, nBlocks = ((len + 8) >> 6) + 1;
  const words = new Uint32Array(nBlocks * 16);
  for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
  words[len >> 2] |= 0x80 << ((len % 4) * 8);
  words[nBlocks * 16 - 2] = (len * 8) >>> 0;
  words[nBlocks * 16 - 1] = Math.floor(len / 0x20000000);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let blk = 0; blk < nBlocks; blk++) {
    let A = a0, B = b0, Cc = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & Cc) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & Cc); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ Cc ^ D; g = (3 * i + 5) % 16; }
      else { F = Cc ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + words[blk * 16 + g]) >>> 0;
      A = D; D = Cc; Cc = B;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + Cc) >>> 0; d0 = (d0 + D) >>> 0;
  }
  return [a0, b0, c0, d0].map(v => [0, 8, 16, 24].map(sh => ((v >>> sh) & 255).toString(16).padStart(2, '0')).join('')).join('');
}

/* ---------- Evernote .enex ---------- */
function enexDate(s) {
  const m = (s || '').match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : undefined;
}

export function parseEnex(text, notebookName) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error(T('File .enex non valido'));
  const nbKey = 'enex:' + notebookName;
  const out = { notebooks: [{ key: nbKey, name: notebookName, parentKey: null }], notes: [], skipped: [] };
  for (const n of xml.querySelectorAll('note')) {
    const get = sel => n.querySelector(':scope > ' + sel)?.textContent || '';
    const res = new Map(); // md5 -> { mime, bytes, name }
    for (const r of n.querySelectorAll(':scope > resource')) {
      const data = r.querySelector('data');
      if (!data) continue;
      const bytes = unb64(data.textContent);
      res.set(md5(bytes), { mime: r.querySelector('mime')?.textContent || '', bytes, name: r.querySelector('resource-attributes > file-name')?.textContent || T('allegato') });
    }
    const note = {
      key: newRef(), title: get('title'), tags: [...n.querySelectorAll(':scope > tag')].map(t => t.textContent),
      createdAt: enexDate(get('created')), updatedAt: enexDate(get('updated')), notebookKey: nbKey, attachments: [],
    };
    const reminder = enexDate(n.querySelector('note-attributes > reminder-time')?.textContent);
    if (reminder) note.remindAt = reminder;
    // ENML is XHTML: <en-todo/> and <en-media/> are self-closing tags, which the HTML parser doesn't recognise
    const enml = get('content').replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>/g, '').replace(/<(en-todo|en-media)\b([^>]*?)\/>/g, '<$1$2></$1>');
    const doc = new DOMParser().parseFromString(enml, 'text/html');
    const root = doc.querySelector('en-note') || doc.body;
    for (const m of [...root.querySelectorAll('en-media')]) {
      const r = res.get((m.getAttribute('hash') || '').toLowerCase());
      if (!r) { m.remove(); continue; }
      if (IMG_MIME.test(r.mime)) {
        const img = doc.createElement('img');
        img.src = dataUrl(r.mime.replace('jpg', 'jpeg'), r.bytes);
        m.replaceWith(img);
      } else if (r.mime === 'application/pdf') {
        const ref = newRef();
        note.attachments.push({ ref, name: r.name.endsWith('.pdf') ? r.name : r.name + '.pdf', mime: r.mime, bytes: r.bytes });
        const d = doc.createElement('div'); d.className = 'pdf-att'; d.setAttribute('data-att-ref', ref);
        m.replaceWith(d);
      } else {
        out.skipped.push(T("{0}: allegato \"{1}\" ({2})", note.title || T('nota'), r.name, r.mime || T('tipo sconosciuto')));
        m.replaceWith(doc.createTextNode(T("[allegato non importato: {0}]", r.name)));
      }
    }
    for (const c of [...root.querySelectorAll('en-crypt')]) {
      out.skipped.push(T("{0}: testo cifrato di Evernote", note.title || T('nota')));
      c.replaceWith(doc.createTextNode(T('[testo cifrato di Evernote: non importabile]')));
    }
    // Evernote checkboxes (<en-todo checked="true"/>) become checklists
    for (const t of [...root.querySelectorAll('en-todo')]) {
      if (!t.isConnected) continue;
      let blk = t.parentElement;
      if (!blk || blk === root || !/^(DIV|P|LI|SPAN)$/.test(blk.tagName)) blk = null;
      const li = doc.createElement('li');
      if (t.getAttribute('checked') === 'true') li.className = 'checked';
      if (blk) { t.remove(); li.append(...blk.childNodes); }
      else {
        // "loose" checkbox: takes the text up to the next <br>
        let x = t.nextSibling;
        while (x && x.nodeName !== 'BR' && x.nodeName !== 'EN-TODO') { const nx = x.nextSibling; li.append(x); x = nx; }
        if (x?.nodeName === 'BR') x.remove();
      }
      const target = blk || t;
      const prev = target.previousElementSibling;
      if (prev?.tagName === 'UL' && prev.classList.contains('checklist')) { prev.append(li); target.remove(); }
      else { const ul = doc.createElement('ul'); ul.className = 'checklist'; ul.append(li); target.replaceWith(ul); }
    }
    root.querySelectorAll('en-todo').forEach(t => t.remove());
    note.html = root.innerHTML;
    out.notes.push(note);
  }
  return out;
}

/* ---------- Markdown ---------- */
function splitFrontMatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  let listKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const li = line.match(/^\s*-\s+(.*)$/);
    if (li && listKey) { meta[listKey].push(li[1].replace(/^["']|["']$/g, '')); continue; }
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    listKey = null;
    let v = kv[2].trim();
    if (v === '') { meta[kv[1]] = []; listKey = kv[1]; continue; }
    if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    else v = v.replace(/^["']|["']$/g, '');
    meta[kv[1]] = v;
  }
  return { meta, body: md.slice(m[0].length) };
}
const toTs = v => { const t = Date.parse(v); return Number.isFinite(t) ? t : undefined; };

/**
 * Convert Markdown to note HTML. resolve(path) -> { mime, bytes } | null for relative images/attachments;
 * noteRef(target) -> key of the linked note (or null).
 */
async function mdToHtml(md, { resolve, noteRef, note }) {
  const marked = await loadMarked();
  const html = marked.parse(md, { gfm: true, breaks: false });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // GFM checklists: - [ ] / - [x]
  for (const ul of doc.querySelectorAll('ul')) {
    const items = [...ul.children];
    if (!items.length || !items.every(li => li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]'))) continue;
    ul.className = 'checklist';
    for (const li of items) {
      const cb = li.querySelector('input[type=checkbox]');
      if (cb.checked || cb.hasAttribute('checked')) li.classList.add('checked');
      cb.remove();
      const p = li.querySelector(':scope > p');
      if (p && li.children.length === 1) p.replaceWith(...p.childNodes);
    }
  }
  for (const img of [...doc.querySelectorAll('img')]) {
    const src = decodeURI(img.getAttribute('src') || '');
    if (/^data:image\//.test(src)) continue;
    const r = resolve(src);
    if (r && IMG_MIME.test(r.mime)) img.src = dataUrl(r.mime, r.bytes);
    else img.replaceWith(doc.createTextNode(T("[immagine: {0}]", img.getAttribute('alt') || src)));
  }
  for (const a of [...doc.querySelectorAll('a[href]')]) {
    const href = decodeURI(a.getAttribute('href'));
    if (/^(https?:|mailto:)/i.test(href)) continue;
    const key = noteRef(href);
    if (key) { a.setAttribute('href', '#note-ref:' + key); a.className = 'note-link'; continue; }
    const r = resolve(href);
    if (r?.mime === 'application/pdf') {
      const ref = newRef();
      note.attachments.push({ ref, name: a.textContent.trim().replace(/[\\/]/g, '_') || T('documento.pdf'), mime: r.mime, bytes: r.bytes });
      const d = doc.createElement('div'); d.className = 'pdf-att'; d.setAttribute('data-att-ref', ref);
      (a.closest('p') || a).after(d);
      a.remove();
    } else if (r && IMG_MIME.test(r.mime)) {
      const img = doc.createElement('img'); img.src = dataUrl(r.mime, r.bytes); a.replaceWith(img);
    } else a.replaceWith(...a.childNodes);
  }
  // ```mermaid and $$ formulas $$
  for (const code of [...doc.querySelectorAll('pre > code')]) {
    const lang = (code.className.match(/language-([\w+#-]+)/) || [])[1];
    const pre = code.parentElement;
    if (lang === 'mermaid') {
      const d = doc.createElement('div'); d.className = 'mermaid-block'; d.setAttribute('data-src', code.textContent.trim());
      pre.replaceWith(d);
    } else {
      if (lang) pre.setAttribute('data-lang', lang.toLowerCase());
      pre.textContent = code.textContent.replace(/\n$/, '');
    }
  }
  for (const p of [...doc.querySelectorAll('p')]) {
    const m = p.textContent.trim().match(/^\$\$([\s\S]+)\$\$$/);
    if (m && p.children.length === 0) {
      const d = doc.createElement('div'); d.className = 'math-block'; d.setAttribute('data-tex', m[1].trim()); p.replaceWith(d);
    }
  }
  return doc.body.innerHTML;
}

function pathJoin(dir, rel) {
  const parts = (dir ? dir.split('/') : []).concat(rel.split('/'));
  const out = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
}

/** Import a set of Markdown files (with their paths) + resources. files: Map(path -> Uint8Array). */
export async function parseMarkdownSet(files, rootName = '') {
  const out = { notebooks: [], notes: [], skipped: [] };
  const nbKeys = new Map();
  const nbFor = dir => {
    if (!dir) return null;
    if (nbKeys.has(dir)) return nbKeys.get(dir);
    const i = dir.lastIndexOf('/');
    const parentKey = i > 0 ? nbFor(dir.slice(0, i)) : null;
    const key = 'md:' + dir;
    out.notebooks.push({ key, name: dir.slice(i + 1), parentKey });
    nbKeys.set(dir, key);
    return key;
  };
  const mdPaths = [...files.keys()].filter(p => /\.(md|markdown|txt)$/i.test(p) && !p.split('/').some(s => s.startsWith('.') || s === '__MACOSX'));
  const keyByPath = new Map(mdPaths.map(p => [p, newRef()]));
  for (const path of mdPaths) {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const raw = dec.decode(files.get(path)).replace(/^﻿/, '');
    const { meta, body } = /\.txt$/i.test(path) ? { meta: {}, body: raw.replace(/\n/g, '  \n') } : splitFrontMatter(raw);
    const fileTitle = path.slice(path.lastIndexOf('/') + 1).replace(/\.(md|markdown|txt)$/i, '');
    let md = body, title = meta.title;
    if (!title) {
      const h = md.match(/^\s*#\s+(.+)\n?/);
      if (h) { title = h[1].trim(); md = md.slice(h[0].length); } else title = fileTitle;
    }
    const note = {
      key: keyByPath.get(path), title, tags: Array.isArray(meta.tags) ? meta.tags : meta.tags ? String(meta.tags).split(/,\s*/) : [],
      createdAt: toTs(meta.created || meta.date), updatedAt: toTs(meta.updated || meta.modified), notebookKey: nbFor(pathJoin(rootName, dir)), attachments: [],
    };
    const resolve = rel => {
      const p = pathJoin(dir, rel.split('#')[0]);
      const bytes = files.get(p);
      if (!bytes) return null;
      return { bytes, mime: extMime[p.split('.').pop().toLowerCase()] || '' };
    };
    const noteRef = rel => { const p = pathJoin(dir, rel.split('#')[0]); return keyByPath.get(p) || null; };
    note.html = await mdToHtml(md, { resolve, noteRef, note });
    out.notes.push(note);
  }
  return out;
}

/* ---------- Joplin .jex (tar archive with items in "raw" format) ---------- */
function untar(bytes) {
  const files = new Map();
  let off = 0;
  const str = (o, n) => dec.decode(bytes.subarray(o, o + n)).replace(/\0.*$/s, '');
  while (off + 512 <= bytes.length) {
    const name = str(off, 100);
    if (!name) break;
    const size = parseInt(str(off + 124, 12).trim() || '0', 8);
    const prefix = str(off + 345, 155);
    const type = String.fromCharCode(bytes[off + 156] || 48);
    const full = (prefix ? prefix + '/' : '') + name;
    if (type === '0' || type === '\0') files.set(full.replace(/^\.\//, ''), bytes.subarray(off + 512, off + 512 + size));
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

function parseJoplinRaw(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const meta = {};
  let i = lines.length - 1;
  while (i >= 0 && lines[i] === '') i--;
  for (; i >= 0; i--) {
    const m = lines[i].match(/^([a-z_]+): ?(.*)$/);
    if (!m) break;
    meta[m[1]] = m[2];
  }
  const head = lines.slice(0, i + 1);
  const title = head[0] || '';
  const body = head.slice(2).join('\n').replace(/\n+$/, '');
  return { meta, title, body };
}

export async function parseJex(bytes) {
  const files = untar(bytes);
  const items = new Map();
  const resFiles = new Map();
  for (const [p, b] of files) {
    if (p.startsWith('resources/')) resFiles.set(p.slice(10).replace(/\.[^.]*$/, ''), b);
    else if (p.endsWith('.md')) { const it = parseJoplinRaw(dec.decode(b)); items.set(it.meta.id || p.slice(0, -3), it); }
  }
  const out = { notebooks: [], notes: [], skipped: [] };
  const tagsById = new Map(), noteTags = new Map(), resources = new Map();
  for (const it of items.values()) {
    const t = it.meta.type_;
    if (t === '2') out.notebooks.push({ key: 'jex:' + it.meta.id, name: it.title || T('Senza nome'), parentKey: it.meta.parent_id ? 'jex:' + it.meta.parent_id : null });
    else if (t === '5') tagsById.set(it.meta.id, it.title);
    else if (t === '4') resources.set(it.meta.id, { mime: it.meta.mime, name: it.title || it.meta.id, bytes: resFiles.get(it.meta.id) });
  }
  for (const it of items.values()) {
    if (it.meta.type_ === '6') {
      const list = noteTags.get(it.meta.note_id) || [];
      if (tagsById.has(it.meta.tag_id)) list.push(tagsById.get(it.meta.tag_id));
      noteTags.set(it.meta.note_id, list);
    }
  }
  const nbKeys = new Set(out.notebooks.map(n => n.key));
  out.notebooks.forEach(n => { if (n.parentKey && !nbKeys.has(n.parentKey)) n.parentKey = null; });
  const noteIds = new Set([...items.values()].filter(i => i.meta.type_ === '1').map(i => i.meta.id));
  for (const it of items.values()) {
    if (it.meta.type_ !== '1') continue;
    const note = {
      key: 'jex:' + it.meta.id, title: it.title, tags: noteTags.get(it.meta.id) || [],
      createdAt: toTs(it.meta.user_created_time || it.meta.created_time), updatedAt: toTs(it.meta.user_updated_time || it.meta.updated_time),
      notebookKey: it.meta.parent_id && nbKeys.has('jex:' + it.meta.parent_id) ? 'jex:' + it.meta.parent_id : null, attachments: [],
    };
    if (it.meta.is_todo === '1' && Number(it.meta.todo_due) > 0) {
      note.remindAt = Number(it.meta.todo_due);
      if (Number(it.meta.todo_completed) > 0) note.reminderDone = true;
    }
    const resolve = href => {
      const m = href.match(/^:\/([0-9a-f]{32})/);
      const r = m && resources.get(m[1]);
      return r?.bytes ? r : null;
    };
    const noteRef = href => { const m = href.match(/^:\/([0-9a-f]{32})/); return m && noteIds.has(m[1]) ? 'jex:' + m[1] : null; };
    let md = it.body;
    if (it.meta.is_todo === '1') md = `- [${Number(it.meta.todo_completed) > 0 ? 'x' : ' '}] ${it.title}\n\n` + md;
    note.html = await mdToHtml(md, { resolve, noteRef, note });
    out.notes.push(note);
  }
  return out;
}

/* ---------- single entry point ---------- */
/** Detect the file type. 'backup' = encrypted SecretClip backup (handled by the app). */
export async function parseFiles(fileList) {
  const result = { notebooks: [], notes: [], skipped: [], backups: [] };
  const merge = r => { result.notebooks.push(...r.notebooks); result.notes.push(...r.notes); result.skipped.push(...r.skipped); };
  const loose = new Map();
  for (const f of fileList) {
    const name = f.name;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK": recognise the zip even without the extension
    if (/\.enex$/i.test(name)) merge(parseEnex(dec.decode(bytes), name.replace(/\.enex$/i, '')));
    else if (/\.jex$/i.test(name)) merge(await parseJex(bytes));
    else if (/\.json$/i.test(name) || (bytes[0] === 0x7b && !/\.(md|markdown|txt)$/i.test(name))) result.backups.push(JSON.parse(dec.decode(bytes)));
    else if (/\.zip$/i.test(name) || isZip) {
      const { unzipSync } = await loadFflate();
      const entries = unzipSync(bytes);
      const map = new Map(Object.entries(entries).filter(([p]) => !p.endsWith('/')));
      if (map.has('secretclip-backup.json')) { result.backups.push(JSON.parse(dec.decode(map.get('secretclip-backup.json')))); continue; }
      for (const [p, b] of map) if (/\.enex$/i.test(p)) { merge(parseEnex(dec.decode(b), p.split('/').pop().replace(/\.enex$/i, ''))); map.delete(p); }
      // if the zip has a single top folder, it doesn't become an extra notebook
      const tops = new Set([...map.keys()].map(p => p.split('/')[0]));
      let files = map;
      if (tops.size === 1 && [...map.keys()].every(p => p.includes('/'))) {
        const top = [...tops][0] + '/';
        files = new Map([...map].map(([p, b]) => [p.slice(top.length), b]));
      }
      merge(await parseMarkdownSet(files, name.replace(/\.zip$/i, '')));
    } else if (/\.(md|markdown|txt)$/i.test(name)) loose.set(name, bytes);
    else result.skipped.push(T("{0}: formato non supportato", name));
  }
  if (loose.size) merge(await parseMarkdownSet(loose));
  return result;
}

/* ---------- Markdown export ---------- */
/**
 * Note HTML -> Markdown. assets.add(mime, bytes|dataUrl, hint) -> relative path of the saved file.
 * linkTo(noteId) -> relative path of the linked note (or null).
 */
export function htmlToMarkdown(html, { addImage, addPdf, linkTo, rawHtml = false }) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const inline = node => [...node.childNodes].map(inl).join('');
  function inl(n) {
    if (n.nodeType === 3) return n.data.replace(/([\\`*_[\]])/g, '\\$1').replace(/ /g, ' ');
    if (n.nodeType !== 1) return '';
    const t = n.tagName;
    const inner = () => inline(n);
    if (t === 'BR') return '  \n';
    if (t === 'B' || t === 'STRONG') return wrap('**', inner());
    if (t === 'I' || t === 'EM') return wrap('*', inner());
    if (t === 'S' || t === 'STRIKE' || t === 'DEL') return wrap('~~', inner());
    if (t === 'U') return rawHtml ? `<u>${inner()}</u>` : inner();
    // raw Markdown editing: highlighter and text colour stay as inline HTML (marked keeps it)
    if (rawHtml && t === 'MARK') return `<mark class="${escHtml(n.className)}">${inner()}</mark>`;
    if (rawHtml && t === 'SPAN' && /\btc-\w+/.test(n.className)) return `<span class="${escHtml(n.className)}">${inner()}</span>`;
    if (t === 'CODE') return '`' + n.textContent + '`';
    if (t === 'A') {
      const href = n.getAttribute('href') || '';
      const m = href.match(/^#note:(\w+)/);
      const target = m ? linkTo(m[1]) : href;
      return target ? `[${inner()}](${encodeURI(target)})` : inner();
    }
    if (t === 'IMG') { const p = addImage(n.getAttribute('src')); return p ? `![${n.getAttribute('alt') || ''}](${encodeURI(p)})` : ''; }
    if (n.classList.contains('math')) return `$${n.getAttribute('data-tex')}$`;
    if (n.classList.contains('secret')) return T('`[testo cifrato con password: non esportato]`');
    return inner();
  }
  const wrap = (m, s) => (s.trim() ? m + s.trim() + m : s);
  function list(el, depth) {
    const ordered = el.tagName === 'OL', check = el.classList.contains('checklist');
    return [...el.children].filter(c => c.tagName === 'LI').map((li, i) => {
      const subs = [...li.children].filter(c => c.tagName === 'UL' || c.tagName === 'OL');
      const c = li.cloneNode(true);
      c.querySelectorAll(':scope > ul, :scope > ol').forEach(x => x.remove());
      const mark = check ? `- [${li.classList.contains('checked') ? 'x' : ' '}] ` : ordered ? `${i + 1}. ` : '- ';
      return '  '.repeat(depth) + mark + inline(c).trim() + '\n' + subs.map(s => list(s, depth + 1)).join('');
    }).join('');
  }
  function table(t) {
    const rows = [...t.querySelectorAll('tr')].map(tr => [...tr.children].map(c => inline(c).replace(/\|/g, '\\|').trim() || ' '));
    if (!rows.length) return '';
    const w = Math.max(...rows.map(r => r.length));
    const line = r => '| ' + Array.from({ length: w }, (_, i) => r[i] || ' ').join(' | ') + ' |';
    return [line(rows[0]), '| ' + Array(w).fill('---').join(' | ') + ' |', ...rows.slice(1).map(line)].join('\n') + '\n';
  }
  const out = [];
  for (const b of doc.body.childNodes) {
    if (b.nodeType === 3) { if (b.data.trim()) out.push(inl(b)); continue; }
    if (b.nodeType !== 1) continue;
    const t = b.tagName;
    if (/^H[1-4]$/.test(t)) out.push('#'.repeat(+t[1]) + ' ' + inline(b).trim());
    else if (t === 'UL' || t === 'OL') out.push(list(b, 0).trimEnd());
    else if (t === 'PRE') out.push('```' + (b.getAttribute('data-lang') || '') + '\n' + b.textContent.replace(/\n$/, '') + '\n```');
    else if (t === 'BLOCKQUOTE') out.push(inline(b).split('\n').map(l => '> ' + l).join('\n'));
    else if (t === 'TABLE') out.push(table(b).trimEnd());
    else if (t === 'HR') out.push('---');
    else if (t === 'IMG') out.push(inl(b));
    else if (b.classList.contains('math-block')) out.push('$$\n' + b.getAttribute('data-tex') + '\n$$');
    else if (b.classList.contains('mermaid-block')) out.push('```mermaid\n' + b.getAttribute('data-src') + '\n```');
    else if (b.classList.contains('pdf-att')) { const p = addPdf(b.getAttribute('data-att'), b.getAttribute('data-name')); out.push(p ? `[📄 ${b.getAttribute('data-name')}](${encodeURI(p)})` : `[PDF: ${b.getAttribute('data-name')}]`); }
    else { const s = inline(b).trim(); if (s) out.push(s); }
  }
  return out.join('\n\n') + '\n';
}

/** Markdown typed in the raw editor → note HTML (links to notes "#note:ID" are kept). */
export async function markdownToNoteHtml(md) {
  const html = await mdToHtml(md, { resolve: () => null, noteRef: h => (h.match(/^#note:([0-9a-f]{8,64})$/) || [])[1] || null, note: { attachments: [] } });
  return html.replace(/#note-ref:/g, '#note:');
}

export async function zip(files) {
  const { zipSync } = await loadFflate();
  return zipSync(files, { level: 6 });
}
export const yamlStr = s => JSON.stringify(String(s ?? ''));
export { escHtml, unb64, b64 };
