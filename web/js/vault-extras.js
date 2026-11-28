// SecretClip — "vault" features:
//  • 2FA codes (TOTP, RFC 6238) as a block in the note: the secret stays inside the encrypted note;
//    from a key, an otpauth:// address or a QR code (image file, paste, or screenshot)
//  • password generator (random characters, PIN, pronounceable passphrase)
//  • password check: reused and weak passwords written in the notes
//  • share a note as an encrypted file (.scnote) that opens only with a separate password

import { t as T, tp as Tp } from './i18n.js';
import { icon } from './icons.js';
import * as C from './crypto.js';
import { encryptSecret } from './embeds.js';

/* ================================================================================
 * TOTP
 * ================================================================================ */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Decode(s) {
  const clean = s.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  if (!clean || /[^A-Z2-7]/.test(clean)) throw new Error(T('Chiave segreta non valida (servono lettere A-Z e cifre 2-7)'));
  let bits = 0, val = 0;
  const out = [];
  for (const ch of clean) {
    val = (val << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
const ALGOS = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

/** Parse a secret key or an otpauth://totp/… address. */
export function parseOtp(input, label = '') {
  const v = String(input || '').trim();
  if (/^otpauth:\/\//i.test(v)) {
    const u = new URL(v);
    if (u.host.toLowerCase() !== 'totp') throw new Error(T('Sono supportati solo i codici a tempo (TOTP)'));
    const p = u.searchParams;
    const path = decodeURIComponent(u.pathname.replace(/^\//, ''));
    const [issuer0, account] = path.includes(':') ? path.split(/:(.*)/s) : ['', path];
    const issuer = p.get('issuer') || issuer0;
    const algo = (p.get('algorithm') || 'SHA1').toUpperCase();
    const o = { secret: p.get('secret') || '', issuer, account: account || '', algo: ALGOS[algo] ? algo : 'SHA1',
      digits: Math.min(10, Math.max(6, Number(p.get('digits')) || 6)), period: Math.min(300, Math.max(10, Number(p.get('period')) || 30)) };
    base32Decode(o.secret);
    if (label) o.issuer = label;
    return o;
  }
  base32Decode(v);
  return { secret: v.toUpperCase().replace(/[\s-]/g, ''), issuer: label, account: '', algo: 'SHA1', digits: 6, period: 30 };
}
export function otpUri(o) {
  const name = encodeURIComponent(o.issuer ? `${o.issuer}${o.account ? ':' + o.account : ''}` : o.account || 'SecretClip');
  const q = new URLSearchParams({ secret: o.secret, ...(o.issuer ? { issuer: o.issuer } : {}) });
  if (o.algo !== 'SHA1') q.set('algorithm', o.algo);
  if (o.digits !== 6) q.set('digits', String(o.digits));
  if (o.period !== 30) q.set('period', String(o.period));
  return `otpauth://totp/${name}?${q}`;
}
export async function totpCode(o, now = Date.now()) {
  const counter = Math.floor(now / 1000 / o.period);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
  const key = await crypto.subtle.importKey('raw', base32Decode(o.secret), { name: 'HMAC', hash: ALGOS[o.algo] || 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** o.digits).padStart(o.digits, '0');
}

/* ---------- QR codes (jsQR, loaded only when needed) ---------- */
let qrP;
function loadQr() {
  return (qrP ||= new Promise((res, rej) => {
    if (window.jsQR) return res(window.jsQR);
    const s = Object.assign(document.createElement('script'), { src: 'vendor/jsqr/jsQR.js' });
    s.onload = () => res(window.jsQR); s.onerror = () => { qrP = null; rej(new Error(T('Lettore QR non disponibile'))); };
    document.head.append(s);
  }));
}
export async function readQr(blob) {
  const jsQR = await loadQr();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, cv.width, cv.height);
  const img = g.getImageData(0, 0, cv.width, cv.height);
  const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  if (!r?.data) throw new Error(T('Nessun codice QR trovato nell\'immagine'));
  return r.data;
}

/* ================================================================================
 * Password generator
 * ================================================================================ */
const SETS = { lower: 'abcdefghijkmnopqrstuvwxyz', upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ', digits: '23456789', symbols: '!#$%&*+-=?@^_~' };
function randInt(n) { // uniform, without modulo bias
  const lim = Math.floor(0x100000000 / n) * n;
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= lim);
  return a[0] % n;
}
const pick = s => s[randInt(s.length)];
export function generatePassword(kind, len) {
  if (kind === 'pin') return Array.from({ length: len }, () => String(randInt(10))).join('');
  if (kind === 'words') {
    // pronounceable "words" of consonant-vowel syllables, joined by dashes, plus a digit
    const cons = 'bcdfglmnprstvz', vow = 'aeiou';
    const words = Array.from({ length: Math.max(3, len) }, () => {
      const syl = 2 + randInt(2);
      let w = '';
      for (let i = 0; i < syl; i++) w += pick(cons) + pick(vow);
      return w;
    });
    const i = randInt(words.length);
    words[i] = words[i][0].toUpperCase() + words[i].slice(1);
    return words.join('-') + randInt(10);
  }
  const sets = kind === 'alnum' ? [SETS.lower, SETS.upper, SETS.digits] : [SETS.lower, SETS.upper, SETS.digits, SETS.symbols];
  const all = sets.join('');
  const out = sets.map(pick); // at least one character of each kind
  while (out.length < len) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i--) { const j = randInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}
export function entropyBits(kind, len) {
  if (kind === 'pin') return len * Math.log2(10);
  if (kind === 'words') return Math.max(3, len) * 2.5 * Math.log2(14 * 5) + Math.log2(10);
  const n = kind === 'alnum' ? 25 + 24 + 8 : 25 + 24 + 8 + 14;
  return len * Math.log2(n);
}

/* ================================================================================
 * Module wiring
 * ================================================================================ */
export function initVaultExtras(ctx) {
  const { editor, embeds, toast, copy, onChange } = ctx;

  /* ---------- TOTP blocks in the editor ---------- */
  const timers = new WeakMap();
  function readBlock(el) {
    try { return { ...parseOtp(el.getAttribute('data-totp')), issuer: el.getAttribute('data-label') || '' }; } catch { return null; }
  }
  function renderTotp(el) {
    if (el.dataset.shown) return;
    el.dataset.shown = '1';
    el.contentEditable = 'false';
    const o = readBlock(el);
    el.replaceChildren();
    if (!o) { el.append(icon('shield-check', 18), document.createTextNode(' ' + T('Codice 2FA non valido'))); return; }
    const code = document.createElement('span'); code.className = 'totp-code';
    const label = document.createElement('span'); label.className = 'totp-label'; label.textContent = o.issuer || T('Codice 2FA');
    const acc = document.createElement('span'); acc.className = 'totp-acc'; acc.textContent = o.account || '';
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ring.setAttribute('viewBox', '0 0 36 36'); ring.setAttribute('class', 'totp-ring');
    ring.innerHTML = '<circle cx="18" cy="18" r="15" class="bg"/><circle cx="18" cy="18" r="15" class="fg" pathLength="100"/><text x="18" y="22.5" text-anchor="middle"></text>';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button'; copyBtn.className = 'totp-copy'; copyBtn.title = T('Copia il codice'); copyBtn.append(icon('copy', 16));
    const info = document.createElement('span'); info.className = 'totp-info'; info.append(label, acc);
    el.append(icon('shield-check', 20), info, code, ring, copyBtn);
    el.title = T('Codice di verifica in due passaggi · clic per copiarlo, doppio clic per modificare');
    let last = -1;
    const tick = async () => {
      if (!el.isConnected) { clearInterval(timers.get(el)); return; }
      const now = Date.now();
      const left = o.period - (Math.floor(now / 1000) % o.period);
      const slot = Math.floor(now / 1000 / o.period);
      ring.querySelector('.fg').style.strokeDasharray = `${(left / o.period) * 100} 100`;
      ring.querySelector('text').textContent = left;
      el.classList.toggle('ending', left <= 5);
      if (slot !== last) {
        last = slot;
        const c = await totpCode(o, now);
        code.textContent = c.length === 6 ? c.slice(0, 3) + ' ' + c.slice(3) : c.length === 8 ? c.slice(0, 4) + ' ' + c.slice(4) : c;
        code.dataset.code = c;
      }
    };
    tick();
    timers.set(el, setInterval(tick, 1000));
  }
  function render(root = editor) { root.querySelectorAll('div.totp[data-totp]').forEach(renderTotp); }
  /** Saved form: only the data (no live code), the label as visible text (for search and export). */
  function strip(root) {
    root.querySelectorAll('div.totp[data-totp]').forEach(el => {
      el.textContent = '🔐 ' + (el.getAttribute('data-label') || T('Codice 2FA'));
      el.removeAttribute('data-shown'); el.removeAttribute('title'); el.classList.remove('ending');
    });
  }
  editor.addEventListener('click', e => {
    const blk = e.target.closest?.('div.totp[data-totp]');
    if (!blk || !editor.contains(blk)) return;
    e.preventDefault();
    const c = blk.querySelector('.totp-code')?.dataset.code;
    if (c) { copy(c); blk.classList.add('copied'); setTimeout(() => blk.classList.remove('copied'), 700); }
  });
  editor.addEventListener('dblclick', e => {
    const blk = e.target.closest?.('div.totp[data-totp]');
    if (blk && editor.contains(blk)) { e.preventDefault(); e.stopPropagation(); editTotp(blk); }
  });

  function editTotp(existing = null) {
    const o = existing ? readBlock(existing) : null;
    let inputs;
    const fromImage = async blob => {
      try {
        const data = await readQr(blob);
        const p = parseOtp(data);
        inputs.secret.value = data;
        if (!inputs.label.value && p.issuer) inputs.label.value = p.issuer;
        toast(T('Codice QR letto'));
      } catch (ex) { toast(ex.message, 4500); }
    };
    inputs = embeds.openDialog({
      title: existing ? T('Modifica codice 2FA') : T('Codice 2FA (TOTP)'),
      help: T('Incolla la <b>chiave segreta</b> o l\'indirizzo <code>otpauth://</code> mostrato dal sito quando attivi la verifica in due passaggi, ') +
        T('oppure scegli/incolla (Ctrl+V) uno <b>screenshot del codice QR</b>. La chiave resta solo dentro la nota cifrata.'),
      fields: [
        { name: 'label', label: T('Nome (es. GitHub, banca)'), value: o?.issuer || '' },
        { name: 'secret', label: T('Chiave segreta o otpauth://'), type: 'password', value: existing ? existing.getAttribute('data-totp') : '' },
      ],
      preview: async (i, box) => {
        box.replaceChildren();
        if (!i.secret.value.trim()) return;
        try {
          const p = parseOtp(i.secret.value, i.label.value.trim());
          const c = await totpCode(p);
          box.textContent = T('Codice attuale: {0}', c);
        } catch (ex) { box.textContent = ex.message; }
      },
      buttons: [
        { label: T('📷 Da immagine QR…'), fn: () => { pickImage().then(f => f && fromImage(f)); return false; } },
        ...(existing ? [{ label: T('Rimuovi'), cls: 'secondary danger', fn: () => { ctx.snapshot(); existing.remove(); onChange(); } }] : []),
        { label: T('Annulla') },
        { label: existing ? T('Salva') : T('Inserisci'), cls: 'primary', fn: i => {
          const p = parseOtp(i.secret.value, i.label.value.trim());
          const label = i.label.value.trim() || p.issuer || '';
          const div = existing || document.createElement('div');
          div.className = 'totp';
          div.setAttribute('data-totp', /^otpauth:/i.test(i.secret.value.trim()) ? i.secret.value.trim() : otpUri({ ...p, issuer: label }));
          if (label) div.setAttribute('data-label', label.slice(0, 80)); else div.removeAttribute('data-label');
          if (existing) { ctx.snapshot(); delete div.dataset.shown; renderTotp(div); onChange(); }
          else { embeds.insertNode(div, true); renderTotp(div); onChange(); }
        } },
      ],
    });
    // paste of a QR screenshot inside the dialog
    const dlg = inputs.secret.closest('dialog');
    const onPaste = e => {
      const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); fromImage(f); }
    };
    dlg.addEventListener('paste', onPaste);
    dlg.addEventListener('close', () => dlg.removeEventListener('paste', onPaste), { once: true });
  }
  function pickImage() {
    return new Promise(res => {
      const inp = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
      inp.addEventListener('change', () => res(inp.files[0] || null));
      ctx.pickFile(inp);
    });
  }

  /* ---------- password generator ---------- */
  const GEN_KINDS = [['all', 'Lettere, numeri e simboli'], ['alnum', 'Lettere e numeri'], ['words', 'Parole pronunciabili'], ['pin', 'Solo cifre (PIN)']];
  function openGenerator() {
    let pw = '';
    let prefKind = 'all', prefLen = 20;
    try { const s = JSON.parse(localStorage.getItem('sc.pwgen') || '{}'); if (s.kind) prefKind = s.kind; if (s.len) prefLen = s.len; } catch { /* default */ }
    const labels = GEN_KINDS.map(([, l]) => T(l));
    const kindOf = i => GEN_KINDS[labels.indexOf(i.kind.value)]?.[0] || 'all';
    const lenOf = (i, k) => Math.min(k === 'words' ? 10 : 128, Math.max(k === 'pin' ? 4 : k === 'words' ? 3 : 8, Number(i.len.value) || 0));
    const regen = (i, box) => {
      const k = kindOf(i), len = lenOf(i, k);
      pw = generatePassword(k, len);
      try { localStorage.setItem('sc.pwgen', JSON.stringify({ kind: k, len: Number(i.len.value) || len })); } catch { /* not saved */ }
      const bits = Math.round(entropyBits(k, len));
      box.replaceChildren();
      const out = document.createElement('div'); out.className = 'pwgen-out'; out.textContent = pw;
      const meter = document.createElement('div'); meter.className = 'pwgen-meter';
      const lvl = bits < 40 ? 'weak' : bits < 70 ? 'ok' : 'strong';
      meter.innerHTML = `<span class="bar ${lvl}" style="width:${Math.min(100, bits / 1.28)}%"></span>`;
      const txt = document.createElement('div'); txt.className = 'pwgen-bits';
      txt.textContent = T('{0} bit di entropia · {1}', bits, lvl === 'weak' ? T('debole') : lvl === 'ok' ? T('discreta') : T('robusta'));
      box.append(out, meter, txt);
    };
    let box;
    const inputs = embeds.openDialog({
      title: T('🎲 Genera una password'),
      help: T('Generata sul dispositivo con il generatore casuale crittografico. Per le parole, la lunghezza è il numero di parole.'),
      fields: [
        { name: 'kind', label: T('Tipo'), type: 'select', options: labels, value: T(GEN_KINDS.find(([k]) => k === prefKind)?.[1] || GEN_KINDS[0][1]) },
        { name: 'len', label: T('Lunghezza'), type: 'number', value: String(prefLen) },
      ],
      preview: (i, b) => { box = b; regen(i, b); },
      buttons: [
        { label: T('↻ Rigenera'), fn: i => { regen(i, box); return false; } },
        { label: T('Copia'), fn: () => { copy(pw); toast(T('Password copiata')); return false; } },
        { label: T('🔏 Inserisci cifrata'), fn: () => {
          // after this dialog closes (the caret goes back to the note), ask the password of the encrypted text
          const val = pw;
          setTimeout(async () => {
            const p = await askPassword(T('Password per aprire il testo cifrato (diversa da quella generata)'));
            if (!p) return;
            if (p.length < 4) { toast(T('Minimo 4 caratteri')); return; }
            const span = document.createElement('span');
            span.className = 'secret';
            span.setAttribute('data-secret', await encryptSecret(val, p));
            span.textContent = '🔒 ' + T('password generata');
            span.contentEditable = 'false';
            embeds.insertNode(span, false);
            onChange();
            toast(T('🔒 Password inserita cifrata'));
          }, 0);
        } },
        { label: T('Inserisci'), cls: 'primary', fn: () => { embeds.insertNode(document.createTextNode(pw), false); onChange(); } },
      ],
    });
    // the number field: regenerate as you type
    inputs.len.min = 3; inputs.len.max = 128;
  }

  /* ---------- password check (reused / weak) ---------- */
  const PW_RE = /(?:^|[\s(>])(?:password|passwd|pwd|pass|parola chiave|pin|passcode|codice)\s*[:=]\s*(\S{3,})/gi;
  function findPasswords(text) {
    const out = [];
    for (const m of text.matchAll(PW_RE)) {
      const v = m[1].replace(/[.,;)]+$/, '');
      if (v.length >= 3 && !/^(\*+|•+|x+|\.{3}|-+|_+|\?+)$/i.test(v)) out.push(v);
    }
    return out;
  }
  async function sha1Hex(p) { return [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(p)))].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase(); }
  /**
   * Have I Been Pwned, with k-anonymity: only the first 5 characters of the SHA-1 of each password leave the
   * device (the service returns all the suffixes with that prefix, padded with fake ones, and the match is
   * done here). Returns Map(sha1 -> times seen in breaches).
   */
  async function pwnedCounts(hashes) {
    const out = new Map();
    const byPrefix = new Map();
    for (const h of hashes) { const p = h.slice(0, 5); (byPrefix.get(p) || byPrefix.set(p, []).get(p)).push(h); }
    for (const [prefix, list] of byPrefix) {
      const r = await fetch('https://api.pwnedpasswords.com/range/' + prefix, { headers: { 'Add-Padding': 'true' }, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit' });
      if (!r.ok) throw new Error(T('Servizio non raggiungibile ({0})', r.status));
      const counts = new Map((await r.text()).split(/\r?\n/).map(l => l.trim().split(':')).filter(x => x.length === 2).map(([s, c]) => [prefix + s.toUpperCase(), Number(c)]));
      for (const h of list) out.set(h, counts.get(h) || 0);
    }
    return out;
  }
  async function hashPw(p) { return C.toB64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p))).slice(0, 16); }
  async function passwordCheck() {
    const notes = ctx.notes();
    const groups = new Map(); // hash -> {notes:Set, weak}
    let scanned = 0, locked = 0, found = 0;
    for (const n of notes) {
      const html = ctx.readableHtml(n);
      if (n.protected && !html) { locked++; continue; }
      scanned++;
      const text = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/div|\/li|\/h\d|\/td)\b[^>]*>/gi, '\n$&'), 'text/html').body.textContent || '';
      for (const p of findPasswords(text)) {
        found++;
        const h = await hashPw(p);
        const g = groups.get(h) || { notes: new Set(), weak: ctx.strength(p) < 50, len: p.length, sha1: await sha1Hex(p) };
        g.notes.add(n.id);
        groups.set(h, g);
      }
    }
    const reused = [...groups.values()].filter(g => g.notes.size > 1);
    const weak = [...groups.values()].filter(g => g.weak);
    const box = document.createElement('div');
    box.className = 'pwcheck';
    const sec = (title, list, cls) => {
      const h = document.createElement('h3'); h.textContent = title; h.className = cls;
      box.append(h);
      if (!list.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = T('Nessuna.'); box.append(p); return; }
      list.forEach((g, i) => {
        const row = document.createElement('div'); row.className = 'pwcheck-row';
        const lab = document.createElement('span'); lab.className = 'pwcheck-lab';
        lab.textContent = cls === 'reused' ? T('Password n. {0} ({1} caratteri), in {2} note:', i + 1, g.len, g.notes.size) : T('{0} caratteri, in:', g.len);
        row.append(lab);
        for (const id of g.notes) {
          const n = ctx.getNote(id);
          const b = document.createElement('button'); b.type = 'button'; b.className = 'linkish';
          b.textContent = n?.title || T('Senza titolo');
          b.addEventListener('click', () => { box.closest('dialog')?.close(); ctx.openNote(id); });
          row.append(b);
        }
        box.append(row);
      });
    };
    embeds.openDialog({
      title: T('🛡 Controllo password'),
      help: T('Cerca nelle note le righe tipo <code>Password: …</code> o <code>PIN = …</code> e segnala quelle <b>ripetute</b> in più note e quelle <b>deboli</b>. ') +
        T('Le password non vengono mostrate né salvate: il controllo avviene in memoria, sul dispositivo.'),
      preview: (i, b) => {
        b.replaceChildren(box);
        const sum = document.createElement('p');
        sum.className = 'pwcheck-sum';
        sum.textContent = T('Note controllate: {0} · password trovate: {1}', scanned, found) + (locked ? ' · ' + Tp(locked, '1 nota bloccata esclusa', '{0} note bloccate escluse') : '');
        box.prepend(sum);
      },
      buttons: [
        { label: T('🌐 Cerca nelle violazioni note'), fn: async () => { await breachCheck(); return false; } },
        { label: T('Chiudi'), cls: 'primary' },
      ],
    });
    sec(T('Ripetute'), reused, 'reused');
    sec(T('Deboli'), weak, 'weak');
    const breachBox = document.createElement('div');
    box.append(breachBox);
    async function breachCheck() {
      const all = [...groups.values()];
      if (!all.length) { breachBox.textContent = T('Nessuna password da controllare.'); return; }
      if (!confirm(T('Controllare le password su Have I Been Pwned?\n\nViene inviato solo l\'inizio (5 caratteri) dell\'impronta SHA-1 di ogni password: né le password né le impronte complete lasciano il dispositivo.'))) return;
      breachBox.textContent = T('Controllo in corso…');
      try {
        const counts = await pwnedCounts(all.map(g => g.sha1));
        const pwned = all.filter(g => counts.get(g.sha1) > 0).sort((a, b) => counts.get(b.sha1) - counts.get(a.sha1));
        breachBox.replaceChildren();
        const h = document.createElement('h3'); h.className = 'weak'; h.textContent = T('Trovate in violazioni di dati');
        breachBox.append(h);
        if (!pwned.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = T('Nessuna delle {0} password compare nelle violazioni note.', all.length); breachBox.append(p); return; }
        for (const g of pwned) {
          const row = document.createElement('div'); row.className = 'pwcheck-row';
          const lab = document.createElement('span'); lab.className = 'pwcheck-lab';
          lab.textContent = T('{0} caratteri, vista {1} volte, in:', g.len, counts.get(g.sha1).toLocaleString());
          row.append(lab);
          for (const id of g.notes) {
            const n = ctx.getNote(id);
            const b = document.createElement('button'); b.type = 'button'; b.className = 'linkish';
            b.textContent = n?.title || T('Senza titolo');
            b.addEventListener('click', () => { box.closest('dialog')?.close(); ctx.openNote(id); });
            row.append(b);
          }
          breachBox.append(row);
        }
      } catch (ex) { breachBox.textContent = T('Controllo non riuscito: {0}', ex.message); }
    }
  }

  /* ---------- share a note as an encrypted file (.scnote) ---------- */
  const SHARE_ITER = 600_000;
  // optional expiry, checked by SecretClip when the file is opened (inside the encryption: it can't be edited without the password)
  const SHARE_EXP = [['Mai', 0], ['Dopo 1 giorno', 86400e3], ['Dopo 7 giorni', 7 * 86400e3], ['Dopo 30 giorni', 30 * 86400e3]];
  async function exportShared(n, html) {
    const doc = new DOMParser().parseFromString(await ctx.inlineAttImages(html), 'text/html');
    const attachments = [];
    for (const blk of [...doc.querySelectorAll('.pdf-att[data-att], .audio-att[data-att]')]) {
      const id = blk.getAttribute('data-att');
      try {
        const bytes = await ctx.loadAttachment(id);
        const meta = ctx.getItem(id) || {};
        const ref = 'r' + attachments.length;
        const audio = blk.classList.contains('audio-att');
        attachments.push({ ref, name: meta.name || blk.getAttribute('data-name') || (audio ? 'audio.webm' : 'file.pdf'), mime: meta.mime || (audio ? blk.getAttribute('data-mime') || 'audio/webm' : 'application/pdf'), data: C.toB64(bytes) });
        blk.removeAttribute('data-att'); blk.setAttribute('data-att-ref', ref);
      } catch { blk.remove(); }
    }
    doc.querySelectorAll('a.note-link').forEach(a => a.replaceWith(...a.childNodes)); // links to notes the recipient doesn't have
    return { v: 1, app: 'SecretClip', title: n.title || '', html: doc.body.innerHTML, tags: n.tags || [], createdAt: n.createdAt || n.updatedAt, attachments };
  }
  function shareNote() {
    const n = ctx.currentNote();
    if (!n) return;
    embeds.openDialog({
      title: T('Condividi come file cifrato'),
      help: T('Crea un file <b>.scnote</b> con questa nota (testo, immagini, PDF) cifrato con AES-256-GCM. ') +
        T('Mandalo a chi vuoi e comunica la password <b>per un altro canale</b> (a voce, SMS…). Si apre con SecretClip: Impostazioni → Backup, import ed export → Importa.'),
      fields: [{ name: 'p1', label: T('Password del file'), type: 'password' }, { name: 'p2', label: T('Ripeti password'), type: 'password' },
        { name: 'exp', label: T('Il file scade'), type: 'select', options: SHARE_EXP.map(e => T(e[0])), value: T(SHARE_EXP[0][0]) }],
      buttons: [
        { label: T('🎲 Genera'), fn: i => { const p = generatePassword('words', 4); i.p1.value = i.p2.value = p; i.p1.type = i.p2.type = 'text'; return false; } },
        { label: T('Annulla') },
        { label: T('Crea il file'), cls: 'primary', fn: async i => {
          if (!i.p1.value || i.p1.value !== i.p2.value) throw new Error(T('Le password non coincidono'));
          if (i.p1.value.length < 8) throw new Error(T('Minimo 8 caratteri'));
          await ctx.flushSave();
          const cur = ctx.currentNote();
          const payload = await exportShared(cur, ctx.readableHtml(cur));
          const ms = SHARE_EXP.find(e => T(e[0]) === i.exp.value)?.[1] || 0;
          if (ms) payload.expiresAt = Date.now() + ms;
          const salt = C.newSalt();
          const key = await C.deriveNoteKey(i.p1.value, salt, SHARE_ITER);
          const { iv, ct } = await C.encryptJSON(key, 'scnote', payload);
          const file = JSON.stringify({ format: 'secretclip-note', v: 1, kdf: 'PBKDF2-SHA256', iter: SHARE_ITER, salt, iv, ct });
          const name = (cur.title || T('nota')).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) + '.scnote';
          ctx.download(new TextEncoder().encode(file), name, 'application/octet-stream');
          toast(T('File creato: comunica la password a parte'), 5000);
        } },
      ],
    });
  }
  /** Decrypt a .scnote file → note in the format of the importers ({title, html, tags, attachments:[{ref,name,mime,bytes}]}). */
  async function readShared(file) {
    const text = await file.text();
    let d;
    try { d = JSON.parse(text); } catch { throw new Error(T('{0}: file non valido', file.name)); }
    if (d.format !== 'secretclip-note') throw new Error(T('{0}: non è una nota SecretClip', file.name));
    for (;;) {
      const p = await askPassword(T('Password del file “{0}”', file.name));
      if (p == null) return null;
      try {
        const key = await C.deriveNoteKey(p, d.salt, d.iter || SHARE_ITER);
        const payload = await C.decryptJSON(key, 'scnote', d);
        if (payload.expiresAt && payload.expiresAt < Date.now()) throw Object.assign(new Error(T('Questo file è scaduto il {0}', new Date(payload.expiresAt).toLocaleString())), { expired: true });
        return { ...payload, attachments: (payload.attachments || []).map(a => ({ ...a, bytes: C.fromB64(a.data) })) };
      } catch (ex) { if (ex.expired) throw ex; toast(T('Password errata'), 3000); }
    }
  }
  function askPassword(title) {
    return new Promise(res => {
      let done = false;
      const inputs = embeds.openDialog({
        title, fields: [{ name: 'p', label: T('Password'), type: 'password' }],
        buttons: [{ label: T('Annulla'), fn: () => { done = true; res(null); } }, { label: T('Apri'), cls: 'primary', fn: i => { done = true; res(i.p.value); } }],
      });
      inputs.p.closest('dialog').addEventListener('close', () => { if (!done) res(null); }, { once: true });
    });
  }

  return {
    render, strip, editTotp, openGenerator, passwordCheck, shareNote, readShared,
    insertItems: () => [
      { label: T('🛡  Codice 2FA (TOTP)…'), fn: () => editTotp() },
      { label: T('🎲  Genera una password…'), fn: openGenerator },
    ],
    moreItems: () => [
      { label: T('🔐  Condividi come file cifrato…'), fn: shareNote },
      { label: T('🛡  Controllo password'), fn: passwordCheck },
    ],
  };
}
