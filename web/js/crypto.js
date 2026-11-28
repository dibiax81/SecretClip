// SecretClip — crypto module (Web Crypto API, no dependencies)
//
// Model:
//   password --Argon2id (64 MiB, 3 passes, 16B salt)--> KEK (AES-KW 256)
//     (vaults created before 0.3 use PBKDF2-SHA256 600k: "Settings → Security" moves them to Argon2id,
//      re-wrapping only the master key)
//   master key (AES-GCM 256, random) encrypted ("wrapped") with the KEK
//   each item (note/notebook) = AES-GCM(master, random 12B iv, AAD = item id)
// Changing the password re-encrypts only the master key, not all the notes.
// AES-KW has an integrity check: wrong password => unwrap fails.


import { t as T } from './i18n.js';
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = globalThis.crypto.subtle;

export const PBKDF2_ITERATIONS = 600_000;

export function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function randomId() {
  return [...randomBytes(12)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- Argon2id (hash-wasm, WebAssembly, loaded only when needed) ---------- */
export const ARGON2 = { m: 65536, t: 3, p: 1 }; // KiB of memory, passes, lanes (OWASP: ≥ 19 MiB / 2 passes)
let argonP;
function loadArgon2() {
  return (argonP ||= new Promise((res, rej) => {
    if (globalThis.hashwasm?.argon2id) return res(globalThis.hashwasm);
    if (typeof document === 'undefined') return rej(new Error('Argon2id not available'));
    const s = Object.assign(document.createElement('script'), { src: 'vendor/hash-wasm/argon2.umd.min.js' });
    s.onload = () => res(globalThis.hashwasm);
    s.onerror = () => { argonP = null; rej(new Error(T('Argon2id non disponibile'))); };
    document.head.append(s);
  }));
}
async function argon2Raw(password, salt, { m, t, p }) {
  const { argon2id } = await loadArgon2();
  return argon2id({ password, salt, parallelism: p, iterations: t, memorySize: m, hashLength: 32, outputType: 'binary' });
}

/** Key-encryption key from the password, with the derivation stored in the metadata. */
async function deriveKEK(password, salt, iterations, kdf = null) {
  if (kdf?.name === 'argon2id') {
    const raw = await argon2Raw(password, salt, kdf);
    return subtle.importKey('raw', raw, { name: 'AES-KW' }, false, ['wrapKey', 'unwrapKey']);
  }
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-KW', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

async function wrapMaster(master, password, useArgon = true) {
  const salt = randomBytes(16);
  const kdf = useArgon ? { name: 'argon2id', ...ARGON2 } : null;
  const kek = await deriveKEK(password, salt, PBKDF2_ITERATIONS, kdf);
  const wrapped = await subtle.wrapKey('raw', master, kek, 'AES-KW');
  // kdf: null removes an older Argon2id setting when the vault is moved back to PBKDF2 (never done today)
  return { salt: toB64(salt), iterations: PBKDF2_ITERATIONS, wrappedKey: toB64(wrapped), kdf };
}

async function unwrapMaster(meta, password, extractable = false) {
  const kek = await deriveKEK(password, fromB64(meta.salt), meta.iterations, meta.kdf);
  try {
    return await subtle.unwrapKey(
      'raw', fromB64(meta.wrappedKey), kek, 'AES-KW',
      { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt']
    );
  } catch {
    throw new Error(T('Password errata'));
  }
}

/** Create a new vault. Returns the metadata to store (no plaintext secret). */
export async function createVault(password) {
  const master = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const wrap = await wrapMaster(master, password);
  return { version: 1, vaultId: randomId(), ...wrap, updatedAt: Date.now() };
}

/** Unlock: returns the NON-extractable master key (it stays only in memory). */
export function unlockVault(meta, password) {
  return unwrapMaster(meta, password, false);
}

/** Change password: same master key, new salt and new KEK (always Argon2id). */
export async function changePassword(meta, oldPassword, newPassword) {
  const master = await unwrapMaster(meta, oldPassword, true);
  const wrap = await wrapMaster(master, newPassword);
  return { ...meta, ...wrap, updatedAt: Date.now() };
}

/** Name of the password derivation of a vault (for the settings). */
export const kdfName = meta => (meta?.kdf?.name === 'argon2id' ? `Argon2id (${Math.round(meta.kdf.m / 1024)} MiB, ${meta.kdf.t})` : `PBKDF2-SHA256 (${(meta?.iterations || 0).toLocaleString()})`);
/** Move a PBKDF2 vault to Argon2id: same password and master key, only the wrapping changes. */
export const upgradeKdf = (meta, password) => changePassword(meta, password, password);

/** Encrypt a JSON object binding it to its id (AAD) to prevent record swapping. */
export async function encryptJSON(key, id, obj) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(id) },
    key,
    enc.encode(JSON.stringify(obj))
  );
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function decryptJSON(key, id, { iv, ct }) {
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(iv), additionalData: enc.encode(id) },
    key,
    fromB64(ct)
  );
  return JSON.parse(dec.decode(pt));
}

/* ---------- Password of a single note (second layer) ----------
 * The content of a protected note is encrypted with a key derived from ITS OWN password
 * (PBKDF2, own salt) and then, like everything else, with the vault master key.
 * AAD = "note:" + id: the inner block can't be swapped with other records. */
export function newSalt() {
  return toB64(randomBytes(16));
}

export async function deriveNoteKey(password, saltB64, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: fromB64(saltB64), iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/* ---------- Biometric unlock (see bio.js) ----------
 * The plain master key is needed ONCE, at setup time (with the password),
 * to encrypt it with the key that the sensor (Windows Hello, fingerprint) derives from the passkey. */
export async function exportMasterRaw(meta, password) {
  const master = await unwrapMaster(meta, password, true);
  return new Uint8Array(await subtle.exportKey('raw', master));
}

/** Import the master key as NON-extractable (as after unlocking with the password). */
export function importMaster(raw) {
  return subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/* ---------- Recovery key (printable "recovery kit") ----------
 * A random 160-bit code wraps the SAME master key a second time (meta.recovery), with Argon2id like the
 * password. If the password is forgotten, the code unwraps the master key and a new password is set.
 * The code is shown once and never stored in plain text anywhere. */
const B32 = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789'.split(''); // no I, L, O, U (Crockford-like, easy to read and type)
export function newRecoveryCode() {
  const b = randomBytes(20);
  let bits = 0, val = 0, out = '';
  for (const x of b) {
    val = (val << 8) | x; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out.match(/.{4}/g).join('-'); // 32 characters in 8 groups
}
/** Normalised code: upper case, without spaces and dashes, with the look-alike letters mapped. */
export const normCode = c => String(c || '').toUpperCase().replace(/[\s-]+/g, '').replace(/[IL]/g, '1').replace(/O/g, '0').replace(/U/g, 'V');
export async function addRecovery(meta, password) {
  const master = await unwrapMaster(meta, password, true);
  const code = newRecoveryCode();
  const w = await wrapMaster(master, normCode(code));
  return { meta: { ...meta, recovery: { ...w, createdAt: Date.now() }, updatedAt: Date.now() }, code };
}
export async function removeRecovery(meta, password) {
  await unwrapMaster(meta, password, false); // proves the password
  const { recovery: _r, ...rest } = meta;
  return { ...rest, updatedAt: Date.now() };
}
/** Forgotten password: the recovery code unlocks the master key, which gets a new password. */
export async function recoverVault(meta, code, newPassword) {
  if (!meta?.recovery) throw new Error(T('Nessun kit di recupero per questo archivio'));
  let master;
  try { master = await unwrapMaster(meta.recovery, normCode(code), true); }
  catch { throw new Error(T('Codice di recupero errato')); }
  const wrap = await wrapMaster(master, newPassword);
  return { ...meta, ...wrap, updatedAt: Date.now() };
}

/* ---------- Decoy vault (password under duress) ----------
 * meta.decoy holds a SECOND master key wrapped with the decoy password. Unlocking with that password opens
 * only the items encrypted with the decoy key; the real items simply fail to decrypt and stay invisible.
 * The real master key also keeps a copy of the decoy key (meta.decoy.byMain, encrypted with it), so the
 * real vault recognises the decoy items and doesn't report them as damaged. */
export async function createDecoy(meta, mainKey, mainPassword, decoyPassword) {
  await unwrapMaster(meta, mainPassword, false);
  if (decoyPassword === mainPassword) throw new Error(T('La password esca deve essere diversa da quella vera'));
  const decoy = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const w = await wrapMaster(decoy, decoyPassword);
  const raw = new Uint8Array(await subtle.exportKey('raw', decoy));
  const byMain = await encryptJSON(mainKey, 'decoy-key', { raw: toB64(raw) });
  const key = await subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  raw.fill(0);
  return { meta: { ...meta, decoy: { ...w, byMain, createdAt: Date.now() }, updatedAt: Date.now() }, key };
}
export async function decoyKeyFromMain(meta, mainKey) {
  if (!meta?.decoy?.byMain) return null;
  try {
    const { raw } = await decryptJSON(mainKey, 'decoy-key', meta.decoy.byMain);
    return subtle.importKey('raw', fromB64(raw), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } catch { return null; }
}
/** Unlock trying the real password and, if configured, the decoy one (both always derived: same timing). */
export async function unlockAny(meta, password) {
  const tries = [unwrapMaster(meta, password, false).then(k => ({ key: k, decoy: false }))];
  if (meta?.decoy?.wrappedKey) tries.push(unwrapMaster(meta.decoy, password, false).then(k => ({ key: k, decoy: true })));
  const res = await Promise.allSettled(tries);
  const ok = res.find(r => r.status === 'fulfilled');
  if (!ok) throw new Error(T('Password errata'));
  return ok.value;
}
/** Change the decoy password while inside the decoy vault (the real one stays untouched). */
export async function changeDecoyPassword(meta, oldPassword, newPassword) {
  const k = await unwrapMaster(meta.decoy, oldPassword, true);
  const w = await wrapMaster(k, newPassword);
  return { ...meta, decoy: { ...meta.decoy, ...w }, updatedAt: Date.now() };
}
export async function removeDecoy(meta, mainPassword) {
  await unwrapMaster(meta, mainPassword, false);
  const { decoy: _d, ...rest } = meta;
  return { ...rest, updatedAt: Date.now() };
}
