// SecretClip — unlock with Windows Hello, fingerprint or face (WebAuthn + PRF extension). Optional.
//
// Setup (needs the password): a passkey is created on the device; with the PRF extension the sensor
// returns a 32-byte secret that exists only inside the authenticator. From that secret (HKDF) comes
// a key that encrypts the master key; the result stays ONLY on this device (it doesn't go to Drive).
// Unlock: the sensor gives back the same secret, which decrypts the master key. No password is stored.
// If you change the vault password, biometric unlock keeps working (the master key is the same).

import * as C from './crypto.js';
import * as db from './db.js';
import { t as T } from './i18n.js';

const enc = new TextEncoder();

export async function isAvailable() {
  try {
    return !!window.PublicKeyCredential && window.isSecureContext &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch { return false; }
}

export async function isEnrolled(vaultId) {
  const b = await db.getMeta('bio');
  return !!b && b.vaultId === vaultId;
}

async function prfToKey(prf) {
  const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('secretclip-bio-v1'), info: enc.encode('master-key-wrap') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function getPrf(credId, salt) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: C.randomBytes(32),
      allowCredentials: [{ type: 'public-key', id: credId }],
      userVerification: 'required',
      timeout: 60000,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const r = cred?.getClientExtensionResults?.().prf?.results?.first;
  if (!r) throw new Error(T('Questo dispositivo non supporta lo sblocco biometrico per SecretClip (manca l\'estensione PRF)'));
  return r;
}

function friendly(ex) {
  if (ex?.name === 'NotAllowedError') return new Error(T('Operazione annullata o tempo scaduto'));
  if (ex?.name === 'SecurityError') return new Error(T('Sblocco biometrico non disponibile in questa versione dell\'app'));
  return ex instanceof Error ? ex : new Error(String(ex));
}

/** Turn on: requires the vault password. */
export async function enroll(meta, password) {
  const raw = await C.exportMasterRaw(meta, password); // fails if the password is wrong
  try {
    const salt = C.randomBytes(32);
    const cred = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'SecretClip' },
        user: { id: C.randomBytes(16), name: 'SecretClip', displayName: T('SecretClip – archivio cifrato') },
        challenge: C.randomBytes(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: 60000,
        extensions: { prf: { eval: { first: salt } } },
      },
    });
    const ext = cred.getClientExtensionResults?.().prf;
    if (ext && ext.enabled === false) throw new Error(T('Il sensore di questo dispositivo non supporta l\'estensione PRF richiesta'));
    const credId = new Uint8Array(cred.rawId);
    const prf = ext?.results?.first || await getPrf(credId, salt); // some systems return the secret only with get()
    const key = await prfToKey(prf);
    const box = await C.encryptJSON(key, 'bio:' + meta.vaultId, { k: C.toB64(raw) });
    await db.setMeta('bio', { vaultId: meta.vaultId, credId: C.toB64(credId), salt: C.toB64(salt), ...box, created: Date.now() });
  } catch (ex) { throw friendly(ex); }
  finally { raw.fill(0); }
}

/** Unlock: returns the master key (non-extractable). */
export async function unlock(vaultId) {
  const b = await db.getMeta('bio');
  if (!b || b.vaultId !== vaultId) throw new Error(T('Sblocco biometrico non attivo'));
  try {
    const prf = await getPrf(C.fromB64(b.credId), C.fromB64(b.salt));
    const key = await prfToKey(prf);
    const { k } = await C.decryptJSON(key, 'bio:' + vaultId, b);
    const raw = C.fromB64(k);
    const master = await C.importMaster(raw);
    raw.fill(0);
    return master;
  } catch (ex) {
    if (ex?.name === 'OperationError') throw new Error(T('Passkey non valida: disattiva e riattiva lo sblocco biometrico'));
    throw friendly(ex);
  }
}

export const disable = () => db.delMeta('bio');
