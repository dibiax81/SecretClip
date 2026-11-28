// SecretClip — settings UI of the extra sync targets (WebDAV / Nextcloud, local folder, S3), and
// "Restore from…" for them on the first-run screen. The storage logic is in filestore.js.

import { t as T } from './i18n.js';
import { icon } from './icons.js';
import { KINDS, available, getConfig, setConfig, pickFolder, isDesktop } from './filestore.js';

const FIELDS = {
  webdav: [
    { k: 'url', label: 'Indirizzo della cartella WebDAV', ph: 'https://cloud.esempio.it/remote.php/dav/files/marco/SecretClip/' },
    { k: 'user', label: 'Utente', ph: 'marco' },
    { k: 'pass', label: 'Password (meglio una password per app)', type: 'password' },
  ],
  folder: [
    { k: 'path', label: 'Cartella', ph: isDesktop ? 'C:\\Users\\marco\\Sync\\SecretClip' : '', desktop: true },
  ],
  s3: [
    { k: 'endpoint', label: 'Endpoint', ph: 'https://s3.eu-central-1.amazonaws.com' },
    { k: 'region', label: 'Regione', ph: 'eu-central-1' },
    { k: 'bucket', label: 'Bucket', ph: 'il-mio-bucket' },
    { k: 'prefix', label: 'Cartella nel bucket', ph: 'SecretClip' },
    { k: 'key', label: 'Access key ID', ph: 'AKIA…' },
    { k: 'secret', label: 'Secret access key', type: 'password' },
    { k: 'style', label: 'Indirizzi', type: 'select', options: [['path', 'endpoint/bucket (MinIO, B2, R2, la maggior parte)'], ['virtual', 'bucket.endpoint (AWS classico)']] },
  ],
};
const HELP = {
  webdav: 'Nextcloud: Impostazioni → Personale → Sicurezza → crea una password per app; l\'indirizzo è in File → Impostazioni → WebDAV (aggiungi una cartella, es. SecretClip/).',
  folder: 'Una cartella sincronizzata da Syncthing, Dropbox, iCloud Drive, OneDrive desktop o una condivisione di rete. Ci finiscono solo file cifrati.',
  s3: 'La chiave serve solo per questo bucket: crea un utente/token con i permessi di lettura, scrittura, elenco ed eliminazione su quel bucket.',
};

export function initTargets(api) {
  const { el, $ } = api;
  const sel = $('#cloud-provider');
  for (const kind of Object.keys(KINDS)) {
    if (!available(kind)) continue;
    sel.append(el('option', { value: kind }, T(KINDS[kind].label)));
  }
  if (!isDesktop) sel.after(el('p', { class: 'muted small-text web-store-note' }, T('WebDAV e S3 sono disponibili nell\'app desktop (Windows, macOS, Linux).')));

  /* ---------- settings fields ---------- */
  const box = el('div', { class: 'cloud-store', hidden: true });
  $('.cloud-onedrive').after(box);
  const inputs = {};
  function build(kind) {
    box.replaceChildren();
    if (!FIELDS[kind]) return;
    const cfg = getConfig(kind);
    inputs[kind] = {};
    box.append(el('p', { class: 'muted small-text' }, T(HELP[kind])));
    for (const f of FIELDS[kind]) {
      let inp;
      if (f.type === 'select') {
        inp = el('select', {}, ...f.options.map(([v, l]) => el('option', { value: v }, T(l))));
        inp.value = cfg[f.k] || f.options[0][0];
      } else {
        inp = el('input', { type: f.type || 'text', placeholder: f.ph || '', autocomplete: 'off', spellcheck: 'false' });
        inp.value = cfg[f.k] || '';
      }
      inputs[kind][f.k] = inp;
      if (kind === 'folder') {
        if (!isDesktop) { // browser: the folder is picked, not typed
          inp.readOnly = true;
          inp.value = cfg.picked || '';
          inp.placeholder = T('nessuna cartella scelta');
        }
        box.append(el('label', {}, T(f.label), el('div', { class: 'row tight' }, inp,
          el('button', { type: 'button', class: 'secondary small', onclick: async () => {
            try {
              const p = await pickFolder();
              if (!p) return;
              if (isDesktop) inp.value = p; else { inp.value = p; setConfig('folder', { picked: p }); }
            } catch (ex) { if (ex.name !== 'AbortError') api.smsg(ex.message); }
          } }, icon('folder', 15), el('span', {}, T('Scegli…'))))));
      } else box.append(el('label', {}, T(f.label), inp));
    }
    box.append(el('p', { class: 'muted small-text' }, T('Le credenziali restano solo su questo dispositivo. I file caricati sono cifrati: il server non può leggerli.')));
  }
  function show(kind) {
    box.hidden = !FIELDS[kind];
    if (FIELDS[kind]) build(kind);
  }
  function save(kind) {
    if (!inputs[kind]) return;
    const cfg = { ...getConfig(kind) };
    for (const [k, inp] of Object.entries(inputs[kind])) cfg[k] = inp.value.trim();
    if (kind === 'webdav' && cfg.url && !/^https?:\/\//i.test(cfg.url)) cfg.url = 'https://' + cfg.url;
    if (kind === 's3' && cfg.endpoint && !/^https?:\/\//i.test(cfg.endpoint)) cfg.endpoint = 'https://' + cfg.endpoint;
    setConfig(kind, cfg);
  }

  /* ---------- first-run screen: restore from one of these targets ---------- */
  const kinds = Object.keys(KINDS).filter(available);
  if (kinds.length) {
    const btn = el('button', { type: 'button', class: 'vault-ghost', onclick: () => restoreDialog() }, icon('hard-drive', 18), el('span', {}, T('Ripristina da WebDAV, cartella o S3…')));
    $('#btn-restore-ms').after(btn);
  }
  function restoreDialog() {
    const labels = kinds.map(k => T(KINDS[k].label));
    let kind = kinds[0];
    const fieldsOf = k => FIELDS[k].filter(f => f.type !== 'select' && !(k === 'folder' && !isDesktop)).map(f => ({ name: f.k, label: T(f.label), type: f.type, placeholder: f.ph, value: getConfig(k)[f.k] || '' }));
    const open = () => api.embeds.openDialog({
      title: T('Ripristina da {0}', T(KINDS[kind].label)),
      help: T(HELP[kind]),
      fields: [{ name: '__kind', label: T('Servizio'), type: 'select', options: labels, value: T(KINDS[kind].label) }, ...fieldsOf(kind)],
      buttons: [
        ...(kind === 'folder' ? [{ label: T('Scegli la cartella…'), fn: async i => {
          const p = await pickFolder();
          if (p && isDesktop) i.path.value = p;
          if (p && !isDesktop) setConfig('folder', { picked: p });
          return false;
        } }] : []),
        { label: T('Annulla') },
        { label: T('Ripristina'), cls: 'primary', fn: async i => {
          const cfg = { ...getConfig(kind) };
          for (const f of fieldsOf(kind)) cfg[f.name] = i[f.name].value.trim();
          setConfig(kind, cfg);
          await api.restoreFrom(kind);
        } },
      ],
    });
    const inputs = open();
    inputs.__kind.addEventListener('change', () => { kind = kinds[labels.indexOf(inputs.__kind.value)]; restoreDialog.reopen(); });
    restoreDialog.reopen = () => { const i2 = open(); i2.__kind.addEventListener('change', () => { kind = kinds[labels.indexOf(i2.__kind.value)]; restoreDialog.reopen(); }); };
  }

  return { show, save };
}
