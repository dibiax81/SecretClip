// SecretClip — crypto module (Web Crypto API, no dependencies)
//
// Model:
//   password --PBKDF2-SHA256 (600k iter, 16B salt)--> KEK (AES-KW 256)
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

async function deriveKEK(password, salt, iterations) {
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-KW', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

async function wrapMaster(master, password) {
  const salt = randomBytes(16);
  const kek = await deriveKEK(password, salt, PBKDF2_ITERATIONS);
  const wrapped = await subtle.wrapKey('raw', master, kek, 'AES-KW');
  return { salt: toB64(salt), iterations: PBKDF2_ITERATIONS, wrappedKey: toB64(wrapped) };
}

async function unwrapMaster(meta, password, extractable = false) {
  const kek = await deriveKEK(password, fromB64(meta.salt), meta.iterations);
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

/** Change password: same master key, new salt and new KEK. */
export async function changePassword(meta, oldPassword, newPassword) {
  const master = await unwrapMaster(meta, oldPassword, true);
  const wrap = await wrapMaster(master, newPassword);
  return { ...meta, ...wrap, updatedAt: Date.now() };
}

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
