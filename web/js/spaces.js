// SecretClip — shared notebooks, end-to-end encrypted (Evernote "shared notebooks", Joplin Server sharing,
// without a server that can read anything).
//
// Model
//   • Every person has an identity key pair (ECDH P-256), kept encrypted in their own vault. The public
//     half is the "invite code" (SCID1:…) with a short fingerprint to compare by voice or in person.
//   • A shared notebook is a "space": its own random AES-256 key (the notebook key) and its own folder on a
//     storage everybody can reach (WebDAV/Nextcloud share, Syncthing/Dropbox folder, S3 bucket).
//     The folder holds the records encrypted with the notebook key — exactly like a vault — plus one
//     member-<fingerprint>.json per person with the notebook key encrypted for that person
//     (ECDH with a one-time key + HKDF + AES-GCM). The storage never sees a key.
//   • Joining: the owner adds your invite code; you point SecretClip at the same folder; your app finds the
//     member file for your fingerprint and unwraps the notebook key with your private key.
//   • The notebook key is pinned in your vault at the first join: a member file later replaced by someone
//     with write access to the folder is ignored (and reported).
// Limits (said in the interface too): removing a person stops future invitations of that file but they keep
// what they already synced and the key; for a clean cut, create a new shared notebook and move the notes.

import { t as T, tp as Tp, locale } from './i18n.js';
import { icon } from './icons.js';
import { makeDb } from './db.js';
import { makeStore, KINDS, available, pickFolder, isDesktop } from './filestore.js';
import { sync, fetchStub } from './sync.js';

const subtle = crypto.subtle;
const enc = new TextEncoder();
const b64 = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');

/* ================================================================================
 * Crypto (exported for the tests)
 * ================================================================================ */
export async function fingerprint(spkiB64) {
  return hex(await subtle.digest('SHA-256', unb64(spkiB64))).slice(0, 32);
}
export const fmtFp = fp => fp.slice(0, 24).toUpperCase().match(/.{4}/g).join(' ');
export async function newIdentity(name) {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return { name, pub: b64(await subtle.exportKey('spki', kp.publicKey)), priv: b64(await subtle.exportKey('pkcs8', kp.privateKey)), createdAt: Date.now() };
}
const importPub = spki => subtle.importKey('spki', unb64(spki), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
const importPriv = pkcs8 => subtle.importKey('pkcs8', unb64(pkcs8), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
async function kek(shared, salt, info) {
  const base = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Encrypt the notebook key (raw bytes) for a member's public key. */
export async function wrapFor(rawKey, memberPub, spaceId, memberFp) {
  const eph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: await importPub(memberPub) }, eph.privateKey, 256);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await kek(shared, salt, `SecretClip space key v1|${spaceId}|${memberFp}`);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`${spaceId}|${memberFp}`) }, k, rawKey);
  return { eph: b64(await subtle.exportKey('spki', eph.publicKey)), salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
export async function unwrapWith(wrap, myPrivPkcs8, spaceId, myFp) {
  const shared = await subtle.deriveBits({ name: 'ECDH', public: await importPub(wrap.eph) }, await importPriv(myPrivPkcs8), 256);
  const k = await kek(shared, unb64(wrap.salt), `SecretClip space key v1|${spaceId}|${myFp}`);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(wrap.iv), additionalData: enc.encode(`${spaceId}|${myFp}`) }, k, unb64(wrap.ct)));
}
export const inviteCode = id => `SCID1:${encodeURIComponent(id.name || '')}:${id.pub}`;
export function parseInvite(code) {
  const m = String(code || '').trim().match(/^SCID1:([^:]*):([A-Za-z0-9+/=]{60,})$/);
  if (!m) throw new Error(T('Codice di invito non valido (inizia con SCID1:)'));
  return { name: decodeURIComponent(m[1]), pub: m[2] };
}

export function initSpaces(api) {
  const { el, state, toast, embeds, $, C } = api;
  const rt = new Map(); // spaceId -> { item, db, store, key, raw, status }

  /* ================================================================================
   * Identity
   * ================================================================================ */
  const identityItem = () => [...state.items.values()].find(i => i.type === 'identity') || null;
  async function identity() {
    let id = identityItem();
    if (!id) id = await api.saveItem({ id: C.randomId(), type: 'identity', ...(await newIdentity('')) });
    if (!id.fp) id = await api.saveItem({ ...id, fp: await fingerprint(id.pub) });
    return id;
  }

  /* ================================================================================
   * Runtime of the spaces (from the 'space' items of the vault)
   * ================================================================================ */
  const spaceItems = () => [...state.items.values()].filter(i => i.type === 'space' && !i.left);
  async function open(item) {
    if (rt.has(item.spaceId)) return rt.get(item.spaceId);
    const raw = unb64(item.nbk);
    const key = await subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const db = makeDb('secretclip-space-' + item.spaceId);
    if (!(await db.getMeta('vault'))) await db.setMeta('vault', { version: 1, vaultId: item.spaceId, space: true, updatedAt: item.joinedAt || Date.now() });
    const r = { item, db, store: makeStore(item.kind, item.cfg), key, raw, status: '' };
    rt.set(item.spaceId, r);
    return r;
  }
  /** Decrypt the records of every space into state.items (called by loadItems). */
  async function loadInto(items, revTimes) {
    for (const it of spaceItems()) {
      let r;
      try { r = await open(it); } catch (ex) { console.warn('space', ex); continue; }
      for (const rec of await r.db.getAllItems()) {
        if (rec.deleted) continue;
        const rv = rec.id.match(/^r-([0-9a-f]{24})-(\d+)$/);
        if (rv) { const l = revTimes.get(rv[1]) || []; l.push(Number(rv[2])); revTimes.set(rv[1], l); continue; }
        if (rec.id.startsWith('c-') || !rec.ct) continue;
        try {
          const obj = await C.decryptJSON(r.key, rec.id, rec);
          items.set(rec.id, { ...obj, id: rec.id, updatedAt: rec.updatedAt, _space: it.spaceId });
        } catch { /* not readable with this key */ }
      }
    }
  }
  function clear() { rt.clear(); }

  /* ---------- routing of writes (used by saveItem / deleteItem / saveRaw / loadRaw) ---------- */
  function spaceOfNb(nbId) {
    for (let nb = state.items.get(nbId), g = 0; nb && g < 30; nb = state.items.get(nb.parentId), g++) {
      if (nb.spaceRoot) return nb.spaceRoot;
      if (nb._space) return nb._space;
    }
    return null;
  }
  /** Space an item must be written to (null = the private vault). */
  function target(obj) {
    if (obj.type === 'note') return spaceOfNb(obj.notebookId);
    if (obj.type === 'notebook') return obj.spaceRoot || spaceOfNb(obj.parentId);
    if (obj.type === 'attachment') return state.items.get(obj.noteId)?._space || null;
    return null;
  }
  function targetRaw(id) {
    const rv = id.match(/^r-([0-9a-f]{24})-\d+$/);
    if (rv) return state.items.get(rv[1])?._space || null;
    const c = id.match(/^c-(a-[0-9a-f]{24})-\d+$/);
    if (c) return state.items.get(c[1])?._space || null;
    return null;
  }
  const route = sp => (sp && rt.get(sp) ? rt.get(sp) : null);

  /** Move a record between the private vault and a space (or between spaces), re-encrypting it. */
  async function moveRecord(id, from, to) {
    if (from === to) return;
    const src = from ? route(from) : null, dst = to ? route(to) : null;
    const sdb = src ? src.db : api.db, skey = src ? src.key : state.key;
    const ddb = dst ? dst.db : api.db, dkey = dst ? dst.key : state.key;
    let rec = await sdb.getItem(id);
    if (!rec || rec.deleted) return;
    if (rec.stub) rec = await fetchStub(rec, src ? { db: src.db, drive: src.store } : {});
    const obj = await C.decryptJSON(skey, id, rec);
    await ddb.putItem({ id, ...(await C.encryptJSON(dkey, id, obj)), updatedAt: Date.now(), deleted: false, dirty: true });
    await sdb.putItem({ id, iv: '', ct: '', updatedAt: Date.now(), deleted: true, dirty: true });
  }
  /** Attachments (+ pieces) and earlier versions of a note follow it. */
  async function relocateExtras(noteId, from, to) {
    if (from === to) return;
    for (const a of [...state.items.values()].filter(x => x.type === 'attachment' && x.noteId === noteId)) {
      for (let i = 0; i < (a.chunks || 0); i++) await moveRecord(`c-${a.id}-${i}`, from, to);
      await api.saveItem(a); // routed to the note's space
    }
    for (const t of state.revTimes.get(noteId) || []) await moveRecord(`r-${noteId}-${t}`, from, to);
  }
  /** After a notebook changed parent: its subtree and notes follow the space of the new place. */
  async function relocateTree(nbId) {
    const ids = api.nbSubtree(nbId);
    for (const id of ids) {
      const nb = state.items.get(id);
      if (nb && (nb._space || null) !== target(nb)) await api.saveItem(nb);
    }
    for (const n of api.allNotes().filter(x => ids.has(x.notebookId))) {
      const to = target(n), from = n._space || null;
      if (from === to) continue;
      if (n.protected?.nb) continue; // protected-notebook notes keep their encryption, moved with the notebook
      await api.saveItem(n);
      await relocateExtras(n.id, from, to);
    }
  }

  /* ================================================================================
   * Sync of the spaces
   * ================================================================================ */
  let syncing = false;
  async function syncAll({ quiet = true } = {}) {
    if (syncing || !state.key || state.decoy) return null;
    syncing = true;
    const total = { up: 0, down: 0, conflicts: [] };
    try {
      for (const it of spaceItems()) {
        const r = await open(it);
        try {
          if (!r.store.isConnected()) await r.store.connect(false);
          await checkPinned(r);
          const res = await sync({ db: r.db, drive: r.store, lazyAttachments: api.settings.lazyAtt });
          total.up += res.up; total.down += res.down;
          for (const c of res.conflicts) total.conflicts.push({ ...c, _space: it.spaceId });
          r.status = T('Sincronizzato {0}', new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
        } catch (ex) {
          r.status = T('Errore: {0}', ex.message);
          if (!quiet) toast(T('Quaderno condiviso “{0}”: {1}', it.name, ex.message), 6000);
        }
      }
    } finally { syncing = false; }
    return total;
  }
  /** The notebook key must still be the pinned one (a replaced member file is ignored and reported). */
  async function checkPinned(r) {
    if (r.pinChecked) return;
    const me = await identity();
    const files = await r.store.listFiles();
    const mine = files.find(f => f.name === `member-${me.fp.slice(0, 16)}.json`);
    if (!mine) { r.status = T('Non sei (più) tra i membri'); return; }
    try {
      const m = await r.store.download(mine.id);
      const raw = await unwrapWith(m.wrap, me.priv, r.item.spaceId, me.fp);
      if (b64(raw) !== r.item.nbk) toast(T('⚠ Quaderno condiviso “{0}”: la chiave nella cartella è cambiata. Uso quella già fidata; chiedi al proprietario.', r.item.name), 9000);
    } catch { /* unreadable: keep the pinned key */ }
    r.pinChecked = true;
  }

  /* ================================================================================
   * Create / join / members / leave
   * ================================================================================ */
  const KIND_LIST = () => Object.keys(KINDS).filter(available);
  const FIELDS = {
    webdav: [['url', 'Indirizzo della cartella WebDAV condivisa'], ['user', 'Utente'], ['pass', 'Password (per app)', 'password']],
    folder: [['path', 'Cartella condivisa']],
    s3: [['endpoint', 'Endpoint'], ['region', 'Regione'], ['bucket', 'Bucket'], ['prefix', 'Cartella nel bucket'], ['key', 'Access key ID'], ['secret', 'Secret access key', 'password']],
  };
  /** Dialog to choose the storage of a space. Resolves { kind, cfg } or null. */
  function locationDialog({ title, help, okLabel }) {
    return new Promise(res => {
      const kinds = KIND_LIST();
      if (!kinds.length) { toast(T('Nessuna destinazione disponibile qui: usa l\'app desktop'), 6000); res(null); return; }
      let kind = kinds[0], done = false;
      const labels = kinds.map(k => T(KINDS[k].label));
      const show = () => {
        const fields = [{ name: '__k', label: T('Dove sta la cartella condivisa'), type: 'select', options: labels, value: T(KINDS[kind].label) },
          ...FIELDS[kind].filter(f => !(kind === 'folder' && !isDesktop)).map(([k, l, t]) => ({ name: k, label: T(l), type: t }))];
        const inputs = embeds.openDialog({
          title, help: help + '<br><br>' + T('Serve una cartella che tutti i membri possano leggere e scrivere: una condivisione Nextcloud/WebDAV, una cartella Syncthing o Dropbox, un bucket S3. Ci finiscono solo file cifrati.'),
          fields,
          buttons: [
            ...(kind === 'folder' ? [{ label: T('Scegli la cartella…'), fn: async i => { const p = await pickFolder(); if (p && i.path) i.path.value = p; return false; } }] : []),
            { label: T('Annulla'), fn: () => { done = true; res(null); } },
            { label: okLabel, cls: 'primary', fn: i => {
              const cfg = {};
              for (const [k] of FIELDS[kind]) if (i[k]) cfg[k] = i[k].value.trim();
              if (kind === 'webdav' && cfg.url && !/^https?:\/\//i.test(cfg.url)) cfg.url = 'https://' + cfg.url;
              if (kind === 's3' && cfg.endpoint && !/^https?:\/\//i.test(cfg.endpoint)) cfg.endpoint = 'https://' + cfg.endpoint;
              if (kind === 'folder' && !isDesktop) cfg.picked = 'browser';
              done = true; res({ kind, cfg });
            } },
          ],
        });
        inputs.__k.addEventListener('change', () => { kind = kinds[labels.indexOf(inputs.__k.value)]; show(); });
        inputs.__k.closest('dialog').addEventListener('close', () => { if (!done) { done = true; res(null); } }, { once: true });
      };
      show();
    });
  }

  async function myName() {
    const me = await identity();
    if (me.name) return me.name;
    const n = (prompt(T('Il tuo nome, come lo vedranno gli altri membri:')) || '').trim().slice(0, 60);
    if (n) await api.saveItem({ ...me, name: n });
    return n;
  }

  /** Turn an existing notebook (with its sub-notebooks and notes) into a shared notebook. */
  async function share(nb) {
    if (nb.protected) { toast(T('Un quaderno protetto da password non si può condividere: togli prima la password'), 6000); return; }
    if (spaceOfNb(nb.id)) { openMembers(spaceOfNb(nb.id)); return; }
    const loc = await locationDialog({ title: T('Condividi “{0}”', nb.name), help: T('Le note di questo quaderno (e dei sottoquaderni) vengono cifrate con una chiave nuova, che conosceranno solo le persone che inviti.'), okLabel: T('Condividi') });
    if (!loc) return;
    try {
      await myName();
      const store = makeStore(loc.kind, loc.cfg);
      await store.connect(true);
      const files = await store.listFiles();
      if (files.some(f => f.name === 'vault.json')) throw new Error(T('La cartella contiene già un archivio o un quaderno condiviso: usane una vuota'));
      const spaceId = C.randomId();
      const raw = crypto.getRandomValues(new Uint8Array(32));
      const me = await identity();
      const item = await api.saveItem({ id: C.randomId(), type: 'space', spaceId, name: nb.name, kind: loc.kind, cfg: loc.cfg, nbk: b64(raw), rootNb: nb.id, owner: true, joinedAt: Date.now() });
      raw.fill(0);
      const r = await open(item);
      r.store = store;
      await writeMember(r, me);
      // the root notebook moves into the space, then everything under it
      await api.saveItem({ ...state.items.get(nb.id), spaceRoot: spaceId });
      await relocateTree(nb.id);
      api.renderAll();
      toast(T('“{0}” ora è condiviso. Aggiungi le persone dai Membri.', nb.name), 6000);
      await syncAll({ quiet: false });
      openMembers(spaceId);
    } catch (ex) { toast(ex.message, 7000); }
  }
  async function writeMember(r, person, addedBy = null) {
    const fp = person.fp || await fingerprint(person.pub);
    const wrap = await wrapFor(r.raw, person.pub, r.item.spaceId, fp);
    const nameEnc = await C.encryptJSON(r.key, 'member-name:' + fp, { name: person.name || '' });
    await r.store.raw().write(`member-${fp.slice(0, 16)}.json`, JSON.stringify({ v: 1, spaceId: r.item.spaceId, fp, pub: person.pub, wrap, nameEnc, addedBy: addedBy || fp, addedAt: Date.now() }));
  }
  async function members(r) {
    const out = [];
    for (const f of await r.store.listFiles()) {
      if (!/^member-[0-9a-f]{16}\.json$/.test(f.name)) continue;
      try {
        const m = await r.store.download(f.id);
        let name = '';
        try { name = (await C.decryptJSON(r.key, 'member-name:' + m.fp, m.nameEnc)).name; } catch { name = T('(nome non leggibile)'); }
        out.push({ file: f.id, fp: m.fp, name, addedAt: m.addedAt, pub: m.pub });
      } catch { /* damaged */ }
    }
    return out;
  }

  async function openMembers(spaceId) {
    const r = route(spaceId);
    if (!r) return;
    const me = await identity();
    const box = el('div', { class: 'space-members' }, el('p', { class: 'muted' }, T('Carico i membri…')));
    const draw = async () => {
      let list = [];
      try { if (!r.store.isConnected()) await r.store.connect(true); list = await members(r); }
      catch (ex) { box.replaceChildren(el('p', { class: 'error' }, ex.message)); return; }
      box.replaceChildren(
        el('div', { class: 'sm-list' }, ...list.map(m => el('div', { class: 'sm-row' }, icon('users', 15),
          el('span', { class: 'sm-name' }, m.name || T('Senza nome'), m.fp === me.fp ? el('em', {}, ' ' + T('(tu)')) : ''),
          el('code', { class: 'sm-fp', title: T('Impronta: confrontala con la persona') }, fmtFp(m.fp)),
          r.item.owner && m.fp !== me.fp ? el('button', { type: 'button', class: 'icon mini', title: T('Togli'), onclick: async () => {
            if (!confirm(T('Togliere {0}? Non riceverà più la chiave da questa cartella, ma conserva ciò che ha già sincronizzato. Per un taglio netto crea un nuovo quaderno condiviso e sposta lì le note.', m.name || fmtFp(m.fp)))) return;
            await r.store.raw().remove(m.file); draw();
          } }, icon('x', 13)) : ''))),
        el('p', { class: 'muted small-text' }, T('Stato: {0}', r.status || '—')));
    };
    embeds.openDialog({
      title: T('Membri di “{0}”', r.item.name),
      help: T('Per invitare qualcuno: fatti mandare il suo <b>codice di invito</b> (SecretClip → comando “Il mio codice di invito”), incollalo qui e <b>confronta l\'impronta</b> con lui a voce. Poi condividi con lui la cartella ({0}).', T(KINDS[r.item.kind].label)),
      fields: [{ name: 'code', label: T('Codice di invito da aggiungere'), placeholder: 'SCID1:…' }],
      preview: (i, b) => { b.replaceChildren(box); },
      buttons: [
        { label: T('Il mio codice di invito'), fn: () => { showMyCode(); return false; } },
        { label: T('Chiudi') },
        { label: T('Aggiungi'), cls: 'primary', fn: async i => {
          const p = parseInvite(i.code.value);
          const fp = await fingerprint(p.pub);
          if (!confirm(T('Aggiungere “{0}”?\n\nImpronta: {1}\n\nConfrontala con quella che vede lui nel suo SecretClip: se non coincide, NON aggiungerlo.', p.name || '?', fmtFp(fp)))) return false;
          await writeMember(r, { ...p, fp }, me.fp);
          i.code.value = '';
          toast(T('{0} aggiunto. Ora condividi con lui la cartella.', p.name || fmtFp(fp)), 6000);
          draw();
          return false;
        } },
      ],
    });
    draw();
  }

  async function showMyCode() {
    await myName();
    const me = await identity();
    const code = inviteCode(me);
    embeds.openDialog({
      title: T('Il mio codice di invito'),
      help: T('Mandalo a chi vuole condividere un quaderno con te. Non è segreto: contiene solo la tua chiave pubblica. Quando ti aggiunge, confrontate a voce l\'impronta qui sotto.'),
      fields: [{ name: 'code', label: T('Codice'), type: 'textarea', rows: 3, value: code, readOnly: true }],
      preview: (i, b) => b.replaceChildren(el('p', {}, T('Impronta: '), el('code', { class: 'sm-fp big' }, fmtFp(me.fp)))),
      buttons: [{ label: T('Copia'), fn: () => { api.copy(code); toast(T('Codice copiato')); return false; } }, { label: T('Chiudi'), cls: 'primary' }],
    });
  }

  async function join() {
    const loc = await locationDialog({ title: T('Apri un quaderno condiviso con te'), help: T('Chi ti ha invitato deve averti aggiunto ai membri con il tuo codice di invito e averti dato accesso alla cartella.'), okLabel: T('Apri') });
    if (!loc) return;
    try {
      const me = await identity();
      const store = makeStore(loc.kind, loc.cfg);
      await store.connect(true);
      const files = await store.listFiles();
      const vf = files.find(f => f.name === 'vault.json');
      if (!vf) throw new Error(T('Nella cartella non c\'è un quaderno condiviso SecretClip'));
      const meta = await store.download(vf.id);
      if (!meta.space) throw new Error(T('Questa cartella è un archivio personale, non un quaderno condiviso'));
      if (spaceItems().some(s => s.spaceId === meta.vaultId)) throw new Error(T('Hai già questo quaderno condiviso'));
      const mf = files.find(f => f.name === `member-${me.fp.slice(0, 16)}.json`);
      if (!mf) throw new Error(T('Non sei tra i membri: manda il tuo codice di invito al proprietario (impronta {0})', fmtFp(me.fp)));
      const m = await store.download(mf.id);
      const raw = await unwrapWith(m.wrap, me.priv, meta.vaultId, me.fp);
      const item = await api.saveItem({ id: C.randomId(), type: 'space', spaceId: meta.vaultId, name: '', kind: loc.kind, cfg: loc.cfg, nbk: b64(raw), owner: false, joinedAt: Date.now() });
      raw.fill(0);
      const r = await open(item);
      r.store = store;
      await r.db.setMeta('vault', meta);
      await syncAll({ quiet: false });
      await api.reload();
      const root = [...state.items.values()].find(x => x.type === 'notebook' && x.spaceRoot === meta.vaultId);
      if (root) { await api.saveItem({ ...state.items.get(item.id), name: root.name, rootNb: root.id }); api.selectNb(root.id); }
      toast(T('Quaderno condiviso aggiunto: {0}', root?.name || ''), 5000);
    } catch (ex) { toast(ex.message.includes('decrypt') || ex.name === 'OperationError' ? T('La chiave nella cartella non è per te (codice di invito diverso?)') : ex.message, 7000); }
  }

  async function leave(spaceId) {
    const r = route(spaceId);
    if (!r) return;
    if (!confirm(T('Lasciare il quaderno condiviso “{0}”? Sparisce da questo dispositivo e dagli altri tuoi; le note restano agli altri membri nella cartella condivisa.', r.item.name))) return;
    if (r.item.owner && !confirm(T('Sei il proprietario: i membri continueranno a usarlo, ma non potrai più aggiungere persone. Continuare?'))) return;
    await api.saveItem({ ...state.items.get(r.item.id), left: true });
    await r.db.drop();
    rt.delete(spaceId);
    for (const [id, it] of [...state.items]) if (it._space === spaceId) state.items.delete(id);
    api.closeEditor(); api.selectNb('__all'); api.renderAll();
    toast(T('Quaderno condiviso lasciato'));
  }

  /* ---------- UI hooks ---------- */
  api.addCommands([
    { label: 'Il mio codice di invito (quaderni condivisi)', icon: 'user-plus', run: showMyCode, alias: 'invite share identity' },
    { label: 'Apri un quaderno condiviso con me…', icon: 'users', run: join, alias: 'join shared notebook' },
    { label: 'Condividi il quaderno selezionato…', icon: 'users', run: () => { const nb = state.items.get(state.currentNb); if (nb?.type === 'notebook') share(nb); else toast(T('Seleziona prima un quaderno nella barra laterale')); }, alias: 'share notebook' },
  ]);
  const head = $('#btn-add-nb');
  head.after(el('button', { id: 'btn-join-space', class: 'icon mini', title: T('Apri un quaderno condiviso con te'), onclick: join }, icon('users', 14)));
  api.onLock(clear);
  setInterval(() => { if (state.key && spaceItems().length) api.syncSpaces(); }, 90_000);

  return {
    loadInto, target, targetRaw, route, relocateExtras, relocateTree, syncAll, share, join, leave, openMembers, showMyCode, clear,
    isShared: nb => !!spaceOfNb(nb.id), spaceOfNb, spaceRootOf: nb => nb?.spaceRoot || null,
  };
}
