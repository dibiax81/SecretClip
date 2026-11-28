const api = globalThis.browser || globalThis.chrome;
const IT = (navigator.language || '').toLowerCase().startsWith('it');
const EN = {
  article: 'Article', selection: 'Selection', page: 'Whole page', screenshot: 'Screenshot', bookmark: 'Link only',
  notePh: 'Comment (optional)', tagsPh: 'Tags, comma separated', setup: 'Pairing',
  setupHelp: 'In SecretClip desktop: Settings → Web clipper → turn it on and copy the code.', tokenPh: 'Pairing code',
  images: 'Embed images (asks permission to read the sites\' images)', save: 'Save',
};
if (!IT) {
  document.querySelectorAll('[data-i18n]').forEach(e => { e.textContent = EN[e.dataset.i18n] || e.textContent; });
  document.querySelectorAll('[data-i18n-ph]').forEach(e => { e.placeholder = EN[e.dataset.i18nPh] || e.placeholder; });
}
const L = (it, en) => (IT ? it : en);
const $ = s => document.querySelector(s);
const msg = (t, cls = '') => { $('#msg').textContent = t; $('#msg').className = 'msg ' + cls; };

async function refresh() {
  const s = await api.storage.local.get(['token', 'images']);
  $('#token').value = s.token || '';
  $('#images').checked = !!s.images;
  if (!s.token) { $('#setup').open = true; status(L('da abbinare', 'not paired'), 'err'); return; }
  const r = await api.runtime.sendMessage({ type: 'ping' });
  if (r?.port) status(L('collegato', 'connected'), 'ok');
  else if (r?.error === 'token') { status(L('codice errato', 'wrong code'), 'err'); $('#setup').open = true; }
  else status(L('app non aperta', 'app not running'), 'err');
}
function status(t, cls) { $('#status').textContent = t; $('#status').className = 'status ' + cls; }

$('#save').addEventListener('click', async () => {
  const images = $('#images').checked;
  if (images) {
    const ok = await api.permissions.request({ origins: ['<all_urls>'] });
    if (!ok) $('#images').checked = false;
  }
  await api.storage.local.set({ token: $('#token').value.trim(), images: $('#images').checked });
  msg(L('Salvato', 'Saved'), 'ok');
  refresh();
});
for (const b of document.querySelectorAll('[data-mode]')) {
  b.addEventListener('click', async () => {
    document.querySelectorAll('[data-mode]').forEach(x => { x.disabled = true; });
    msg(L('Invio a SecretClip…', 'Sending to SecretClip…'));
    const tags = $('#tags').value.split(',').map(t => t.trim()).filter(Boolean);
    const r = await api.runtime.sendMessage({ type: 'clip', mode: b.dataset.mode, note: $('#note').value.trim(), tags });
    document.querySelectorAll('[data-mode]').forEach(x => { x.disabled = false; });
    if (r?.ok) { msg(L('✓ Salvato in SecretClip', '✓ Saved to SecretClip'), 'ok'); setTimeout(() => window.close(), 900); }
    else msg(r?.error || L('Non riuscito', 'Failed'), 'err');
  });
}
refresh();
