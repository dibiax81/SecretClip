// SecretClip — audio notes (OneNote): record from the microphone into the note, as an encrypted
// attachment, with an optional transcription made ON THE DEVICE (Whisper, see whisper-worker.js).
// The transcript is stored in the block (data-ocr: searchable like the text of images) with [mm:ss]
// timestamps that jump to that point of the recording.

import { t as T, tp as Tp, lang } from './i18n.js';
import { icon } from './icons.js';

const fmtT = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const MODEL_LABELS = [['tiny', 'Veloce (≈ 40 MB, meno preciso)'], ['base', 'Equilibrato (≈ 80 MB)'], ['small', 'Preciso (≈ 250 MB, lento)']];

export function initAudio(api) {
  const { el, state, toast, embeds, $ } = api;
  const editor = api.editor;

  /* ================================================================================
   * Recording
   * ================================================================================ */
  let rec = null; // { mr, stream, chunks, start, paused, elapsed, timer, bar, ctx }
  function pickMime() {
    for (const m of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']) if (window.MediaRecorder?.isTypeSupported?.(m)) return m;
    return '';
  }
  async function startRecording() {
    if (!api.inNote()) { toast(T('Apri una nota in cui registrare')); return; }
    if (rec) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast(T('Registrazione audio non disponibile su questo dispositivo'), 5000); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (ex) { toast(T('Microfono non disponibile: {0}', ex.message), 5000); return; }
    const mime = pickMime();
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined);
    const noteId = state.currentId;
    const sel = getSelection();
    const range = sel.rangeCount && editor.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    rec = { mr, stream, chunks: [], start: Date.now(), elapsed: 0, paused: false, noteId, range };
    mr.ondataavailable = e => { if (e.data.size) rec?.chunks.push(e.data); };
    mr.start(1000);
    // level meter
    try {
      const ctx = new AudioContext();
      const an = ctx.createAnalyser(); an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      rec.ctx = ctx; rec.an = an;
    } catch { /* meter not available */ }
    const time = el('span', { class: 'rec-time' }, '0:00');
    const meter = el('span', { class: 'rec-meter' }, el('span'));
    const pauseB = el('button', { type: 'button', class: 'icon', title: T('Pausa'), onclick: () => togglePause() }, icon('pause', 17));
    rec.bar = el('div', { class: 'rec-bar' }, el('span', { class: 'rec-dot' }), el('b', {}, T('Registrazione')), time, meter, pauseB,
      el('button', { type: 'button', class: 'soft small', onclick: () => stopRecording(false) }, T('Annulla')),
      el('button', { type: 'button', class: 'primary small', onclick: () => stopRecording(true) }, icon('square-stop', 14), el('span', {}, T('Fine'))));
    document.body.append(rec.bar);
    const buf = new Uint8Array(256);
    rec.timer = setInterval(() => {
      if (!rec) return;
      const secs = rec.elapsed + (rec.paused ? 0 : (Date.now() - rec.start) / 1000);
      time.textContent = fmtT(secs);
      if (rec.an && !rec.paused) {
        rec.an.getByteTimeDomainData(buf);
        let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        meter.firstChild.style.width = `${Math.min(100, peak / 1.2)}%`;
      }
      if (secs > 3 * 3600) stopRecording(true); // safety: 3 hours
    }, 120);
    function togglePause() {
      if (!rec) return;
      if (rec.paused) { rec.mr.resume(); rec.start = Date.now(); rec.paused = false; pauseB.replaceChildren(icon('pause', 17)); pauseB.title = T('Pausa'); }
      else { rec.mr.pause(); rec.elapsed += (Date.now() - rec.start) / 1000; rec.paused = true; pauseB.replaceChildren(icon('play', 17)); pauseB.title = T('Riprendi'); }
      rec.bar.classList.toggle('paused', rec.paused);
    }
  }
  async function stopRecording(keep) {
    if (!rec) return;
    const r = rec; rec = null;
    clearInterval(r.timer);
    r.bar.remove();
    const done = new Promise(res => { r.mr.onstop = res; });
    try { r.mr.stop(); } catch { /* already stopped */ }
    await done;
    r.stream.getTracks().forEach(t => t.stop());
    r.ctx?.close().catch(() => {});
    if (!keep || !r.chunks.length) return;
    const dur = r.elapsed + (r.paused ? 0 : (Date.now() - r.start) / 1000);
    const mime = (r.mr.mimeType || r.chunks[0].type || 'audio/webm').split(';')[0];
    const blob = new Blob(r.chunks, { type: mime });
    if (state.currentId !== r.noteId || !state.key) { toast(T('Registrazione scartata: la nota è stata chiusa'), 5000); return; }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    const name = T('Registrazione {0}', new Date().toLocaleString()).replace(/[/:]/g, '.') + '.' + ext;
    const attId = await api.storeAttachment(r.noteId, name, mime, bytes);
    const blk = audioBlock({ attId, name, size: bytes.length, dur, mime });
    if (r.range) { const s = getSelection(); s.removeAllRanges(); s.addRange(r.range); }
    embeds.insertNode(blk, true);
    render();
    api.scheduleSave();
    if (autoTranscribe()) transcribe(blk);
  }

  function audioBlock({ attId, name, size, dur, mime }) {
    const d = document.createElement('div');
    d.className = 'audio-att';
    d.setAttribute('data-att', attId);
    d.setAttribute('data-name', name);
    d.setAttribute('data-size', String(size));
    d.setAttribute('data-dur', String(Math.round(dur)));
    d.setAttribute('data-mime', mime);
    d.contentEditable = 'false';
    return d;
  }

  /* ================================================================================
   * Rendering of the blocks in the editor (player + transcript)
   * ================================================================================ */
  const players = new WeakMap(); // block -> { audio, url }
  function render(root = editor) {
    for (const blk of root.querySelectorAll('.audio-att')) {
      blk.contentEditable = 'false';
      if (blk.dataset.shown) continue;
      blk.dataset.shown = '1';
      const dur = Number(blk.getAttribute('data-dur')) || 0;
      const play = el('button', { type: 'button', class: 'au-play', title: T('Riproduci') }, icon('play', 18));
      const bar = el('div', { class: 'au-track' }, el('span', { class: 'au-fill' }));
      const time = el('span', { class: 'au-time' }, fmtT(dur));
      const trBtn = el('button', { type: 'button', class: 'soft small au-tr', title: T('Trascrivi sul dispositivo (Whisper)') }, icon('audio-lines', 14), el('span', {}, blk.getAttribute('data-ocr') ? T('Ritrascrivi') : T('Trascrivi')));
      const dl = el('button', { type: 'button', class: 'icon mini', title: T('Scarica la registrazione') }, icon('download', 14));
      const head = el('div', { class: 'au-head' }, play, el('div', { class: 'au-main' }, el('div', { class: 'au-name' }, icon('mic', 13), el('span', {}, blk.getAttribute('data-name') || T('Registrazione'))), el('div', { class: 'au-row' }, bar, time)), trBtn, dl);
      const tx = el('div', { class: 'au-text' });
      blk.replaceChildren(head, tx);
      renderTranscript(blk);
      play.addEventListener('click', e => { e.stopPropagation(); togglePlay(blk); });
      bar.addEventListener('click', e => { e.stopPropagation(); const r = bar.getBoundingClientRect(); seek(blk, (e.clientX - r.left) / r.width * (Number(blk.getAttribute('data-dur')) || 0)); });
      trBtn.addEventListener('click', e => { e.stopPropagation(); transcribe(blk, true); });
      dl.addEventListener('click', async e => {
        e.stopPropagation();
        try { api.downloadBytes(await api.loadAttachment(blk.getAttribute('data-att')), blk.getAttribute('data-name') || 'audio.webm', blk.getAttribute('data-mime') || 'audio/webm'); } catch (ex) { toast(ex.message, 5000); }
      });
    }
  }
  function renderTranscript(blk) {
    const tx = blk.querySelector('.au-text');
    if (!tx) return;
    const text = blk.getAttribute('data-ocr') || '';
    tx.replaceChildren(...text.split('\n').filter(Boolean).map(line => {
      const m = line.match(/^\[(\d+):(\d{2})\]\s?(.*)$/);
      if (!m) return el('p', {}, line);
      const at = Number(m[1]) * 60 + Number(m[2]);
      return el('p', {}, el('button', { type: 'button', class: 'au-ts', title: T('Ascolta da qui'), onclick: e => { e.stopPropagation(); seek(blk, at, true); } }, `${m[1]}:${m[2]}`), ' ', m[3]);
    }));
    tx.hidden = !text;
  }
  async function ensurePlayer(blk) {
    let p = players.get(blk);
    if (p) return p;
    const bytes = await api.loadAttachment(blk.getAttribute('data-att'));
    const url = URL.createObjectURL(new Blob([bytes], { type: blk.getAttribute('data-mime') || 'audio/webm' }));
    const audio = new Audio(url);
    p = { audio, url };
    players.set(blk, p);
    const fill = blk.querySelector('.au-fill'), time = blk.querySelector('.au-time'), btn = blk.querySelector('.au-play');
    const dur = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(blk.getAttribute('data-dur')) || 1);
    audio.addEventListener('timeupdate', () => { fill.style.width = `${Math.min(100, audio.currentTime / dur() * 100)}%`; time.textContent = `${fmtT(audio.currentTime)} / ${fmtT(dur())}`; });
    audio.addEventListener('play', () => btn.replaceChildren(icon('pause', 18)));
    audio.addEventListener('pause', () => btn.replaceChildren(icon('play', 18)));
    audio.addEventListener('ended', () => btn.replaceChildren(icon('play', 18)));
    active.add(p);
    return p;
  }
  const active = new Set();
  async function togglePlay(blk) {
    try {
      const { audio } = await ensurePlayer(blk);
      if (audio.paused) { for (const p of active) if (p.audio !== audio) p.audio.pause(); await audio.play(); } else audio.pause();
    } catch (ex) { toast(ex.message, 5000); }
  }
  async function seek(blk, t, playNow = false) {
    try {
      const { audio } = await ensurePlayer(blk);
      audio.currentTime = Math.max(0, t);
      if (playNow && audio.paused) { for (const p of active) if (p.audio !== audio) p.audio.pause(); await audio.play(); }
    } catch (ex) { toast(ex.message, 5000); }
  }
  function releaseAll() { for (const p of active) { p.audio.pause(); URL.revokeObjectURL(p.url); } active.clear(); }
  /** Saved copy: only the data attributes, no player. */
  function strip(root) {
    root.querySelectorAll('.audio-att').forEach(b => { b.replaceChildren(); b.removeAttribute('data-shown'); b.removeAttribute('contenteditable'); });
  }

  /* ================================================================================
   * Transcription (Whisper in a worker)
   * ================================================================================ */
  const autoTranscribe = () => localStorage.getItem('sc.asrAuto') === '1';
  const asrModel = () => localStorage.getItem('sc.asrModel') || 'base';
  const consented = () => localStorage.getItem('sc.asrOk') === '1';
  let worker = null, seq = 0;
  const waiting = new Map();
  function getWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('./whisper-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') { for (const w of waiting.values()) w.progress?.(m); return; }
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      m.type === 'done' ? w.resolve(m) : w.reject(new Error(m.message));
    };
    worker.onerror = e => { for (const w of waiting.values()) w.reject(new Error(e.message || 'worker')); waiting.clear(); worker = null; };
    return worker;
  }
  /** Audio bytes → 16 kHz mono Float32Array. */
  async function decode16k(bytes) {
    const ctx = new AudioContext();
    try {
      const buf = await ctx.decodeAudioData(bytes.slice().buffer);
      const off = new OfflineAudioContext(1, Math.ceil(buf.duration * 16000), 16000);
      const src = off.createBufferSource();
      src.buffer = buf; src.connect(off.destination); src.start();
      return (await off.startRendering()).getChannelData(0);
    } finally { ctx.close().catch(() => {}); }
  }
  function askConsent() {
    if (consented()) return Promise.resolve(true);
    return new Promise(res => {
      let done = false;
      const inputs = embeds.openDialog({
        title: T('Trascrizione sul dispositivo'),
        help: T('La trascrizione usa Whisper e avviene <b>interamente su questo dispositivo</b>: l\'audio non viene inviato a nessuno. ') +
          T('La prima volta vengono scaricati e poi conservati il motore ONNX (≈ 27 MB, da jsDelivr, verificato con un\'impronta SHA-256) e il modello scelto (da Hugging Face).'),
        fields: [{ name: 'model', label: T('Modello'), type: 'select', options: MODEL_LABELS.map(m => T(m[1])), value: T(MODEL_LABELS.find(m => m[0] === asrModel())[1]) },
          { name: 'auto', label: T('Dopo ogni registrazione'), type: 'select', options: [T('Trascrivi solo quando lo chiedo'), T('Trascrivi sempre in automatico')], value: autoTranscribe() ? T('Trascrivi sempre in automatico') : T('Trascrivi solo quando lo chiedo') }],
        buttons: [
          { label: T('Annulla'), fn: () => { done = true; res(false); } },
          { label: T('Scarica e trascrivi'), cls: 'primary', fn: i => {
            localStorage.setItem('sc.asrModel', MODEL_LABELS[MODEL_LABELS.map(m => T(m[1])).indexOf(i.model.value)]?.[0] || 'base');
            localStorage.setItem('sc.asrAuto', i.auto.value === T('Trascrivi sempre in automatico') ? '1' : '0');
            localStorage.setItem('sc.asrOk', '1');
            done = true; res(true);
          } },
        ],
      });
      inputs.model.closest('dialog').addEventListener('close', () => { if (!done) res(false); }, { once: true });
    });
  }
  async function transcribe(blk, ask = false) {
    if (blk.dataset.busy) return;
    if (!(await askConsent())) return;
    void ask;
    const noteId = state.currentId;
    const btn = blk.querySelector('.au-tr span');
    blk.dataset.busy = '1';
    const say = t => { if (btn) btn.textContent = t; };
    say(T('Preparo…'));
    try {
      const bytes = await api.loadAttachment(blk.getAttribute('data-att'));
      const audio = await decode16k(bytes);
      const id = ++seq;
      const w = getWorker();
      const res = await new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject, progress: m => {
          if (m.status === 'engine') say(T('Scarico il motore…'));
          else if (m.status === 'model') say(m.total ? T('Modello {0}%', Math.round(m.loaded / m.total * 100)) : T('Scarico il modello…'));
          else if (m.status === 'transcribing') say(T('Trascrivo…'));
        } });
        w.postMessage({ id, audio, model: asrModel(), language: lang === 'it' ? 'italian' : null }, [audio.buffer]);
      });
      const lines = res.chunks.length ? res.chunks.map(c => `[${fmtT(c.t)}] ${c.text.trim()}`).filter(l => l.replace(/^\[[^\]]+\]\s*/, '')) : [res.text.trim()];
      const text = lines.join('\n').slice(0, 200000);
      if (state.currentId === noteId && editor.contains(blk)) {
        blk.setAttribute('data-ocr', text);
        renderTranscript(blk);
        api.scheduleSave();
      } else {
        // the note was closed meanwhile: write the transcript into its saved html
        const n = state.items.get(noteId);
        const html = n && api.readableHtml(n);
        if (html) {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const b = doc.querySelector(`.audio-att[data-att="${blk.getAttribute('data-att')}"]`);
          if (b) { b.setAttribute('data-ocr', text); await api.setNoteHtml(noteId, doc.body.innerHTML); }
        }
      }
      toast(T('Trascrizione pronta'));
    } catch (ex) {
      const msg = ex.message === 'INTEGRITY' ? T('Il motore scaricato non corrisponde all\'impronta attesa: trascrizione bloccata per sicurezza.') : T('Trascrizione non riuscita: {0}', ex.message);
      toast(msg, 7000);
    } finally {
      delete blk.dataset.busy;
      say(blk.getAttribute('data-ocr') ? T('Ritrascrivi') : T('Trascrivi'));
    }
  }

  /* ---------- hooks ---------- */
  (api.ext.onNoteRender ||= []).push(() => { releaseAll(); render(); });
  (api.ext.strips ||= []).push(strip);
  api.onLock(() => { releaseAll(); if (rec) stopRecording(false); worker?.terminate(); worker = null; waiting.clear(); });
  api.addInsertItems(() => [{ label: T('🎙  Nota audio (registra)'), fn: startRecording }]);
  api.addCommands([
    { label: 'Registra una nota audio', icon: 'mic', run: startRecording, when: api.inNote, alias: 'audio record voice microphone' },
    { label: 'Impostazioni della trascrizione', icon: 'audio-lines', run: () => { localStorage.removeItem('sc.asrOk'); askConsent(); }, alias: 'whisper transcription' },
  ]);

  return { startRecording, stopRecording, render, transcribe, strip };
}
