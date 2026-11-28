// SecretClip — local <-> cloud (Google Drive or OneDrive, see cloud.js) sync algorithm.
// Strategy: every record has updatedAt; the most recent one wins ("last writer wins").
// If a record changed locally is overtaken by a more recent remote version,
// the local version is returned as a "conflict" and the app keeps it for comparison.
// Deletions are "tombstones" (deleted: true) so they propagate to the other devices.

import { mainDb } from './db.js';
import * as cloud from './cloud.js';
import { t as T } from './i18n.js';

const itemName = id => `item-${id}.json`;
const strip = ({ id, iv, ct, updatedAt, deleted }) => ({ id, iv, ct, updatedAt, deleted: !!deleted });

/** Download the vault metadata from Drive (to restore on a new device). */
export async function fetchRemoteVault(drive = cloud) {
  const files = await drive.listFiles();
  const f = files.find(x => x.name === 'vault.json');
  return f ? drive.download(f.id) : null;
}

/** Download an attachment piece left as a "stub" by a sync with lazyAttachments (see below). */
export async function fetchStub(rec, { db = mainDb, drive = cloud } = {}) {
  const remote = await drive.download(rec.remote);
  const fresh = { ...strip(remote), dirty: false };
  const cur = await db.getItem(rec.id);
  if (!cur || cur.stub) await db.putItem(fresh);
  return cur && !cur.stub ? cur : fresh;
}

/**
 * lazyAttachments: the encrypted pieces of attachments (c-…) not present on this device are recorded as
 * "stubs" { id, updatedAt, remote, stub: true } and downloaded only when an image or PDF is opened.
 * Without it, stubs left by earlier syncs are downloaded now.
 */
export async function sync({ lazyAttachments = false, db = mainDb, drive = cloud } = {}) {
  const meta = await db.getMeta('vault');
  if (!meta) throw new Error(T('Nessun archivio locale'));
  const files = await drive.listFiles();
  const byName = new Map(files.map(f => [f.name, f]));
  const stats = { up: 0, down: 0, conflicts: [] };

  // 1) Vault metadata (salt + encrypted master key)
  const vf = byName.get('vault.json');
  const vProps = { updatedAt: String(meta.updatedAt), vaultId: meta.vaultId };
  if (!vf) {
    await drive.upload('vault.json', meta, vProps);
  } else {
    if (vf.appProperties?.vaultId && vf.appProperties.vaultId !== meta.vaultId) {
      throw new Error(T('Su questo {0} c\'è già un archivio SecretClip diverso. Usa "Ripristina" su un dispositivo vuoto, oppure un altro account.', drive.label()));
    }
    const rUpd = Number(vf.appProperties?.updatedAt || 0);
    if (meta.updatedAt > rUpd) {
      await drive.upload('vault.json', meta, vProps, vf.id);
    } else if (rUpd > meta.updatedAt) {
      const remote = await drive.download(vf.id);
      if (remote.vaultId !== meta.vaultId) throw new Error(T('vaultId remoto non corrispondente'));
      await db.setMeta('vault', remote); // e.g. password changed from another device
    }
  }

  // 2) Encrypted records
  const local = await db.getAllItems();
  const localIds = new Set(local.map(r => r.id));

  for (const rec of local) {
    const f = byName.get(itemName(rec.id));
    const rUpd = f ? Number(f.appProperties?.updatedAt || 0) : -1;

    if (rec.stub) {
      if (!f) continue;
      if (!lazyAttachments || rUpd > rec.updatedAt) {
        const remote = await drive.download(f.id);
        const cur = await db.getItem(rec.id);
        if (cur?.stub) { await db.putItem({ ...strip(remote), dirty: false }); stats.down++; }
      }
      continue;
    }
    if (rec.dirty) {
      if (!f || rec.updatedAt >= rUpd) {
        await drive.upload(itemName(rec.id), strip(rec), { updatedAt: String(rec.updatedAt) }, f?.id);
        const cur = await db.getItem(rec.id);
        if (cur && cur.updatedAt === rec.updatedAt) await db.putItem({ ...cur, dirty: false });
        stats.up++;
      } else {
        const remote = await drive.download(f.id);
        const cur = await db.getItem(rec.id);
        if (cur && cur.updatedAt === rec.updatedAt) {
          await db.putItem({ ...strip(remote), dirty: false });
          if (!rec.deleted) stats.conflicts.push(strip(rec));
          stats.down++;
        }
      }
    } else if (f && rUpd > rec.updatedAt) {
      const remote = await drive.download(f.id);
      const cur = await db.getItem(rec.id);
      if (cur && !cur.dirty) { await db.putItem({ ...strip(remote), dirty: false }); stats.down++; }
    }
  }

  for (const f of files) {
    if (!f.name.startsWith('item-')) continue;
    const id = f.name.slice(5, -5);
    if (localIds.has(id)) continue;
    if (lazyAttachments && id.startsWith('c-')) {
      await db.putItem({ id, updatedAt: Number(f.appProperties?.updatedAt || 0), remote: f.id, stub: true, deleted: false, dirty: false });
      continue;
    }
    const remote = await drive.download(f.id);
    if (remote.id !== id) continue; // odd file: ignored
    await db.putItem({ ...strip(remote), dirty: false });
    stats.down++;
  }

  return stats;
}
